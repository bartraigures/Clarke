// Hit records (docs/damage-visuals.md D0): each damage source leaves the right
// kind of mark in the right place on her hull, from her class's hull spheres;
// marks merge and are capped; a yard's repair leaves patches that weather;
// a save round trip; the same fight at two frame steps leaves the same marks.
import { describe, expect, it } from 'vitest';
import { elementsFromState, stateAt, vec3, type Vec3 } from './kepler';
import { qFromAxes } from './quat';
import { SOL } from './sol';
import { System } from './system';
import { Ship } from './ship';
import { SHIP_CLASSES, fitClass } from './shipclass';
import { PLACED, WEIGHTS, layoutForHull, soundParts } from './damage';
import { collide, fromStation, layout } from './collision';
import { ARMOUR, Fight, presentedSize, type CombatTarget, type HeatPort, type StateFn } from './combat';
import { NPC_CLASSES } from './npcclass';
import { stepHeat, heatAllows } from './heat';
import { HULLS, hullFor } from './hulls';
import { makeHulk, hulkMarks, strikeHulk } from './hulk';
import { pointFrame, smoothGround } from './surface';
import { entryState } from './airflight';
import type { Body } from './system';
import {
  CRUSH_FORCE, GLOW_ON, MAX_MARKS, MARK_TEXELS, PATCH_WEATHER, SKIN_MM, addMark, blowMark, cellsLost, coolRate, glowAt, heatMarks, landingMark, markBlow,
  packMarkTexels, packMarks, repairMarks, ringMarks, testMark, unpackMarks, weathered, type Mark, type MarkHolder,
} from './hitmarks';

const T0 = 8.5e8;
const MU = 3.986004418e14, R0 = 6.771e6;

/** A ship on a circular orbit round Earth, `ahead` m further along than the shooter (pure in t). */
function orbiter(ahead: number, dz = 0): StateFn {
  const v = Math.sqrt(MU / R0);
  const el = elementsFromState(vec3(R0, 0, dz), vec3(0, v, 0), MU, 0);
  return (t, p, q) => stateAt(el, MU, t + ahead / v, p, q);
}
const shooterState = orbiter(0);
const gravity = (p: Vec3, out: Vec3) => {
  const d = Math.hypot(p.x, p.y, p.z), k = -MU / (d * d * d);
  out.x = k * p.x; out.y = k * p.y; out.z = k * p.z;
  return out;
};
function heatPort(capacity: number, reject: number): HeatPort & { H: number; t: number } {
  const port = {
    H: 0, t: 0,
    bring(t: number) { if (t > port.t) { port.H = stepHeat(port.H, { drive: 0, other: 0, reject, capacity }, t - port.t).H; port.t = t; } },
    allows(t: number) { port.bring(t); return heatAllows('weapon', port.H, capacity); },
    add(J: number, t: number) { port.bring(t); port.H = Math.min(capacity, port.H + J); },
  };
  return port;
}
/** A brig (her axes the system's), keeping marks. */
function brigTarget(id: string, state: StateFn, jink = 0): CombatTarget & { holder: MarkHolder } {
  const b = NPC_CLASSES.brig;
  const holder: MarkHolder = { list: [], hull: hullFor('brig'), layout: layoutForHull(b.length, b.nose), q: [0, 0, 0, 1] };
  return { id, name: id, state, parts: soundParts(), layout: holder.layout, length: b.length, size: presentedSize(b.length), jink: () => jink, pd: 0, marks: () => holder, holder };
}
const ARMED = { spinal1: 'coilgun', turret1: 'laser', turret2: 'laser', drone1: 'drone', drone2: 'drone' };

const packetHolder = (): MarkHolder => ({ list: [], hull: HULLS.packet, layout: layoutForHull(112, 57), q: [0, 0, 0, 1] });

describe('a blow leaves a dent where she struck', () => {
  it('a station: a dent on the sphere that struck, on the side toward the station, on the report\'s worst part', () => {
    const sys = new System(SOL);
    const dock = sys.get('highdock');
    const ship = new Ship(dock.parent!, { ...dock.def.elements! }, T0);
    ship.holdStation(dock, 0);
    const s = vec3(), sv = vec3();
    stateAt(dock.def.elements!, dock.orbitMu, T0, s, sv);
    const L = layout(dock);
    // Lying alongside the core, her +z toward it (her z is the system's -y), moving at it at 2 m/s.
    ship.q = qFromAxes(vec3(1, 0, 0), vec3(0, 0, 1), vec3(0, -1, 0));
    const at = fromStation(vec3(0.5 * L.coreR, Math.sqrt(0.98 ** 2 - 0.25) * L.coreR + 9.5 + 1 + 5, 0));
    ship.r.x = s.x + at.x; ship.r.y = s.y + at.y; ship.r.z = s.z + at.z;
    ship.v.x = sv.x; ship.v.y = sv.y - 2; ship.v.z = sv.z;
    ship.setFree(true);
    let hit = null;
    for (let t = 0; t < 30 && !hit; t += 0.05) {
      ship.advance(ship.t + 0.05);
      hit = collide(ship, dock);
    }
    expect(hit).not.toBeNull();
    expect(ship.marks.length).toBe(1);
    const m = ship.marks[0];
    expect(m.kind).toBe('dent');
    // On her +z side (toward the station), on the sphere that struck.
    expect(m.n.z).toBeGreaterThan(0.7);
    expect(Math.abs(m.at.x - hit!.sphere!.x)).toBeLessThan(4);
    // The part: the placed part that lost the most in the report.
    const worst = PLACED.slice().sort((a, b) => ((hit!.parts![b] ?? 0) * WEIGHTS[b]) - ((hit!.parts![a] ?? 0) * WEIGHTS[a]))[0];
    expect(m.part).toBe(worst);
    // Depth from the energy over the crush force; harm the hull lost.
    expect(m.depth!).toBeCloseTo(m.energy / CRUSH_FORCE, 9);
    expect(m.harm).toBeCloseTo(hit!.damage, 9);
  });

  it('a scuff under 2 cm of crush is a scorch; a big blow is wide and deep', () => {
    const h = packetHolder();
    const soft = blowMark(h.hull, h.layout, { centre: HULLS.packet[3].at, n: vec3(0, 1, 0), energy: 1e5, harm: 0.001, t: 0 });
    expect(soft.kind).toBe('scorch');
    const hard = blowMark(h.hull, h.layout, { centre: HULLS.packet[3].at, n: vec3(0, 1, 0), energy: 50e6, harm: 0.9, t: 0 });
    expect(hard.kind).toBe('dent');
    expect(hard.depth).toBeCloseTo(2.5, 6);
    expect(hard.size).toBeGreaterThan(10);
    // Out on the sphere's surface on her +y side, amidships.
    expect(hard.at.y).toBeCloseTo(9.5, 1);
    expect(hard.n.y).toBeCloseTo(1, 6);
  });

  it('ship against ship: each ship marked on her own side toward the other (system normal turned into her axes)', () => {
    const h = packetHolder();
    // Turned a quarter about z: her +y points along the system's -x.
    const s = Math.SQRT1_2;
    h.q = [0, 0, s, s];
    markBlow(h, HULLS.packet[2].at, vec3(-1, 0, 0), 6e6, 0.1, 5);
    expect(h.list[0].n.y).toBeGreaterThan(0.9);
    expect(h.list[0].t).toBe(5);
  });

  it('a hulk rammed: her own marks', () => {
    const earth = { def: { id: 'earth', mu: MU }, pos: vec3(), vel: vec3() } as unknown as Body;
    const hk = makeHulk(1, earth, vec3(R0, 0, 0), vec3(0, Math.sqrt(MU / R0), 0), 0, 50e3);
    hk.q = [0, 0, 0, 1];
    const rep = strikeHulk(hk, HULLS.brig[0].at, 0.2, vec3(-1, 0, 0), 30e6, 10);
    expect(rep.hull).toBeCloseTo(0.2, 9);
    expect(hk.marks.length).toBe(1);
    expect(hk.marks[0].kind).toBe('dent');
    expect(hk.marks[0].n.x).toBeLessThan(-0.9); // her stern, struck from behind
    expect(hk.marks[0].part).toBe('drive');
    expect(hulkMarks(hk).list).toBe(hk.marks);
  });
});

describe('ring ice', () => {
  it('pieces dent the spheres they struck; the fine ice pits her windward face', () => {
    const h = packetHolder();
    const sweep = { energy: 3e6, damage: 0.03, face: vec3(1, 0, 0), hits: [{ energy: 2e6, sphere: 7, n: vec3(1, 0, 0) }] };
    const out = ringMarks(h, sweep, 100);
    expect(out.length).toBe(2);
    const dent = out.find((m) => m.kind !== 'pits')!, pits = out.find((m) => m.kind === 'pits')!;
    expect(dent.at.x).toBeGreaterThan(55); // the collar
    expect(pits.at.x).toBeGreaterThan(50); // her bow, leading
    expect(pits.n.x).toBeGreaterThan(0.9);
    expect(dent.harm + pits.harm).toBeCloseTo(0.03, 9);
  });
});

describe('weapons', () => {
  it('lasers on her radiators: a slot on a radiator wing that grows, and a panel gone for each cell cut', () => {
    const f = new Fight({ t: 0, seed: 9, shooter: { state: shooterState, heat: heatPort(1e12, 1e9), arms: ARMED }, gravity });
    const tg = brigTarget('h', orbiter(100e3));
    f.add(tg);
    f.target = 'h';
    f.aim = 'radiators';
    f.firing.laser = true;
    f.advance(8);
    const marks = tg.holder.list;
    const cuts = marks.filter((m) => m.kind === 'cut');
    expect(cuts.length).toBeGreaterThanOrEqual(1);
    for (const c of cuts) {
      expect(c.part).toBe('radiators');
      expect(Math.abs(c.at.y)).toBeGreaterThan(11); // on a wing, not her body
      expect(Math.hypot(c.to!.x - c.at.x, c.to!.y - c.at.y, c.to!.z - c.at.z)).toBeGreaterThan(0.5);
      expect(glowAt(c, f.t)).toBeGreaterThan(GLOW_ON);
    }
    const gone = marks.filter((m) => m.kind === 'gone');
    const lost = 1 - tg.parts.radiators;
    expect(gone.length).toBe(Math.floor(lost * ARMOUR.radiators.cells + 1e-9));
    expect(new Set(gone.map((m) => m.cell)).size).toBe(gone.length);
    // The shooter is ahead along her orbit (+y in system axes, her axes too): the marks face that way.
    for (const c of cuts) expect(c.n.y).toBeGreaterThanOrEqual(0);
    // Cooling: a 1.5 mm panel dark in about 30 s.
    const c = cuts[0];
    expect(glowAt(c, c.t + 60)).toBeLessThan(GLOW_ON);
  });

  it('slugs make holes near the part aimed at; drones pit it and its neighbours', () => {
    const g = new Fight({ t: 0, seed: 4, shooter: { state: shooterState, heat: heatPort(1e12, 1e9), arms: ARMED }, gravity });
    const h2 = brigTarget('h2', orbiter(20e3));
    g.add(h2);
    g.target = 'h2';
    g.aim = 'drive';
    g.firing.coilgun = true;
    g.advance(60);
    const holes = h2.holder.list.filter((m) => m.kind === 'hole');
    // Every slug that hit made a hole (two close together make one ragged hole: its hits count both).
    expect(holes.reduce((a, m) => a + (m.hits ?? 1), 0)).toBe(g.stats.slugHits);
    for (const m of holes) expect(m.at.x).toBeLessThan(-20); // aft, by her drive
    expect(holes.filter((m) => m.part === 'drive').length).toBeGreaterThan(0);

    const f = new Fight({ t: 0, seed: 3, shooter: { state: shooterState, heat: heatPort(1e12, 1e9), arms: ARMED }, gravity });
    const tg = brigTarget('t', orbiter(300e3, 2000));
    f.add(tg);
    f.target = 't';
    f.aim = 'drive';
    f.launch(0);
    f.advance(1200);
    expect(f.stats.droneHits).toBe(1);
    const pits = tg.holder.list.filter((m) => m.kind === 'pits');
    expect(pits.length).toBeGreaterThanOrEqual(2);
    expect(pits.some((m) => m.part === 'drive')).toBe(true);
  });

  it('the same fight at any frame step leaves the same marks', () => {
    const run = (dts: number[]) => {
      const f = new Fight({ t: 1000, seed: 42, shooter: { state: shooterState, heat: heatPort(5e10, 2e7), arms: ARMED }, gravity });
      const tg = brigTarget('h', orbiter(60e3, 500), 0.5);
      f.add(tg);
      f.target = 'h';
      f.aim = 'radiators';
      f.auto = true;
      f.autoMin = 0.0;
      let t = 1000, i = 0;
      f.launch(1000);
      while (t < 1300) { t = Math.min(1300, t + dts[i++ % dts.length]); f.advance(t); }
      return tg.holder.list;
    };
    const a = run([1 / 60]);
    expect(a.length).toBeGreaterThan(3);
    expect(run([7.3, 0.01, 31, 2])).toEqual(a);
    expect(run([300])).toEqual(a);
  });
});

describe('landing and air', () => {
  it('a hard landing dents her stern rim; a nose-first one her bow', () => {
    const h = packetHolder();
    const m = landingMark(h, 'stern', 0.5 * 3e6 * 4 * 4, 0.05, 1, 1)!;
    expect(m.kind).toBe('dent');
    expect(m.at.x).toBeLessThan(-45);
    expect(m.n.x).toBeLessThan(-0.5);
    expect(m.part).toBe('drive');
    const b = landingMark(h, "bow", 2e5, 0.01, 2, 1)!;
    expect(b.at.x).toBeGreaterThan(50);
    expect(b.kind).toBe("scorch"); // 0.2 MJ: 1 cm of crush, a scuff
  });

  it('a hard touchdown of a real ship leaves the mark (the Packet on the Moon at 4 m/s)', () => {
    const sys = new System(SOL);
    sys.update(T0);
    const moon = sys.get('moon');
    const ship = new Ship(moon, { a: 2e6, e: 0, i: 0, lan: 0, argp: 0, M0: 0, epoch: T0 }, T0);
    fitClass(ship, SHIP_CLASSES.packet);
    const ground = smoothGround(moon);
    ship.groundOf = (b) => (b === moon ? ground : null);
    const fr = pointFrame(moon, 10, 20, moon.def.radius, T0);
    const h0 = ship.gearNow.foot + 0.3;
    const r = vec3(fr.origin.x + fr.up.x * h0, fr.origin.y + fr.up.y * h0, fr.origin.z + fr.up.z * h0);
    const wr = { x: fr.w.y * r.z - fr.w.z * r.y, y: fr.w.z * r.x - fr.w.x * r.z, z: fr.w.x * r.y - fr.w.y * r.x };
    ship.place(moon, r, vec3(wr.x - 4 * fr.up.x, wr.y - 4 * fr.up.y, wr.z - 4 * fr.up.z), T0);
    ship.gear = true;
    ship.q = qFromAxes(fr.up, fr.east, fr.north);
    ship.setFree(true);
    ship.advance(T0 + 3);
    expect(ship.touchdown?.kind).toBe('hard');
    expect(ship.hull).toBeLessThan(1);
    expect(ship.marks.length).toBe(1);
    expect(ship.marks[0].at.x).toBeLessThan(-40);
    expect(ship.marks[0].harm).toBeCloseTo(1 - ship.hull, 6);
  });

  it('an entry that burns her: heat marks on the faces over their limits, their harm the hull the heat took', () => {
    const sys = new System(SOL);
    sys.update(4.2e8);
    const earth = sys.get('earth');
    const e = entryState(earth, { apo: 390e3, peri: 20e3, t: 4.2e8, lead: 60 });
    const ship = new Ship(earth, e.el, 4.2e8);
    ship.setTrim({ mode: 'tail', bank: 0 });
    for (let k = 0; k < 2000 && !ship.crashed && !ship.landed; k++) ship.advance(ship.t + 10);
    const heat = ship.marks.filter((m) => m.kind === 'heat');
    expect(heat.length).toBeGreaterThan(0);
    expect(heat.some((m) => m.face === 'tail' && m.n.x < -0.9)).toBe(true);
    expect(heat.length).toBeLessThanOrEqual(5); // one a face (two for the sides)
    expect(heat.reduce((a, m) => a + m.harm, 0)).toBeGreaterThan(0.05);
  });

  it('heat in air: one mark a face, growing; sides both ways', () => {
    const h = packetHolder();
    heatMarks(h, 'tail', 0.01, 1200, 1);
    heatMarks(h, 'tail', 0.02, 1300, 2);
    expect(h.list.length).toBe(1);
    expect(h.list[0].harm).toBeCloseTo(0.03, 12);
    expect(h.list[0].face).toBe('tail');
    expect(h.list[0].n.x).toBe(-1);
    expect(h.list[0].part).toBe('drive');
    heatMarks(h, 'side', 0.02, 1000, 3);
    expect(h.list.length).toBe(3);
    expect(h.list.filter((m) => m.face === 'side').map((m) => Math.sign(m.n.y)).sort()).toEqual([-1, 1]);
  });
});

describe('the list', () => {
  it('merges nearby marks of a kind on a part, and holds to MAX_MARKS keeping the worst', () => {
    const h = packetHolder();
    const a = blowMark(h.hull, h.layout, { centre: HULLS.packet[2].at, n: vec3(0, 1, 0), energy: 5e6, harm: 0.01, t: 1 });
    const b = blowMark(h.hull, h.layout, { centre: HULLS.packet[2].at, n: vec3(0, 1, 0.05), energy: 5e6, harm: 0.02, t: 2 });
    addMark(h.list, a);
    addMark(h.list, b);
    expect(h.list.length).toBe(1);
    expect(h.list[0].harm).toBeCloseTo(0.03, 12);
    expect(h.list[0].hits).toBe(2);
    expect(h.list[0].depth).toBeCloseTo(10e6 / CRUSH_FORCE, 9);
    // Many holes all round: held to the cap, the worst kept.
    const list: Mark[] = [];
    for (let i = 0; i < 200; i++) {
      const ang = (2 * Math.PI * i) / 200;
      addMark(list, { kind: 'hole', part: 'hold', at: vec3(i - 100, 9 * Math.cos(ang), 9 * Math.sin(ang)), n: vec3(0, Math.cos(ang), Math.sin(ang)), size: 0.35, energy: 1e8, t: i, harm: i === 7 ? 0.5 : 0.001 });
    }
    expect(list.length).toBe(MAX_MARKS);
    expect(list.some((m) => m.harm >= 0.5)).toBe(true);
  });

  it('gone cells: the cells crossed, in order', () => {
    expect(cellsLost(1, 0.9, 24)).toEqual([0, 1]);
    expect(cellsLost(0.9, 0.85, 24)).toEqual([2]);
    expect(cellsLost(0.5, 0.5, 24)).toEqual([]);
    expect(cellsLost(0.01, 0, 24)).toEqual([23]);
  });
});

describe('repairs', () => {
  it('a part made whole: its marks become patches that weather over months; a partial repair mends the oldest in proportion', () => {
    const h = packetHolder();
    for (let i = 0; i < 4; i++) testMark(h, 'hole', 'tanks', i * 10);
    testMark(h, 'dent', 'crew', 5);
    const before = { ...soundParts(), tanks: 0.6, crew: 0.6 };
    // The tanks made whole: all their marks mended. Half the crew decks' damage made good: half of its one mark rounds to one.
    const after = { ...before, tanks: 1, crew: 0.8 };
    const patches = repairMarks(h.list, before, after, 1000);
    expect(h.list.filter((m) => m.part === 'tanks' && m.kind !== 'patch').length).toBe(0);
    expect(patches.length).toBeGreaterThanOrEqual(1);
    expect(patches.every((p) => p.kind === 'patch' && p.t === 1000)).toBe(true);
    const p = h.list.find((m) => m.kind === 'patch' && m.part === 'tanks')!;
    expect(p.was).toBe('hole');
    expect(weathered(p, 1000)).toBe(0);
    expect(weathered(p, 1000 + PATCH_WEATHER)).toBeCloseTo(1 - Math.exp(-1), 9);
    // Of four holes, a part only a quarter mended mends one.
    const h2 = packetHolder();
    for (let i = 0; i < 4; i++) testMark(h2, 'hole', 'hold', i * 10);
    repairMarks(h2.list, { ...soundParts(), hold: 0.6 }, { ...soundParts(), hold: 0.7 }, 99);
    expect(h2.list.filter((m) => m.kind === 'hole').length).toBe(3);
    expect(h2.list.filter((m) => m.kind === 'hole').every((m) => m.t > 0)).toBe(true); // the oldest went
  });

  it('a yard repair on a real ship (ship.repairMarks) after a blow', () => {
    const sys = new System(SOL);
    const dock = sys.get('highdock');
    const ship = new Ship(dock.parent!, { ...dock.def.elements! }, T0);
    ship.hitAt(HULLS.packet[4].at, 0.2, { n: vec3(0, 0, 1), energy: 30e6 });
    expect(ship.marks.length).toBe(1);
    const before = { ...ship.parts };
    ship.hull = 1;
    ship.repairMarks(before);
    expect(ship.marks.map((m) => m.kind)).toEqual(['patch']);
  });
});

describe('saving', () => {
  it('pack and unpack: the same marks (to the saved precision); a round trip is stable; junk is dropped', () => {
    const h = packetHolder();
    testMark(h, 'cut', 'radiators', 12.5);
    testMark(h, 'gone', 'radiators', 13);
    testMark(h, 'dent', 'crew', 14);
    heatMarks(h, 'belly', 0.01, 1100, 15);
    testMark(h, 'patch', 'hold', 16);
    const packed = packMarks(h.list);
    const back = unpackMarks(JSON.parse(JSON.stringify(packed)));
    expect(back.length).toBe(h.list.length);
    expect(packMarks(back)).toEqual(packed);
    for (let i = 0; i < back.length; i++) {
      expect(back[i].kind).toBe(h.list[i].kind);
      expect(back[i].part).toBe(h.list[i].part);
      expect(back[i].at.x).toBeCloseTo(h.list[i].at.x, 1);
    }
    expect(back.find((m) => m.kind === 'gone')!.cell).toBe(0);
    expect(back.find((m) => m.kind === 'heat')!.face).toBe('belly');
    expect(unpackMarks([[99, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1], 'x', null])).toEqual([]);
    expect(unpackMarks(undefined)).toEqual([]);
    // About the size the plan gives: well under a few kB for a ship full of marks.
    expect(JSON.stringify(packed).length).toBeLessThan(800);
  });

  it('a ship\'s snapshot carries her marks; an old snapshot without them loads clean', () => {
    const sys = new System(SOL);
    const dock = sys.get('highdock');
    const ship = new Ship(dock.parent!, { ...dock.def.elements! }, T0);
    ship.hitAt(HULLS.packet[1].at, 0.1, { n: vec3(0, 1, 0), energy: 10e6 });
    const snap = JSON.parse(JSON.stringify(ship.snapshot()));
    const b = new Ship(dock.parent!, { ...dock.def.elements! }, T0);
    b.restore(snap, (id) => sys.get(id));
    expect(packMarks(b.marks)).toEqual(packMarks(ship.marks));
    delete snap.damage.marks;
    b.restore(snap, (id) => sys.get(id));
    expect(b.marks).toEqual([]);
  });
});

describe('for stage D1', () => {
  it('plate thicknesses are combat.ts ARMOUR\'s', () => {
    for (const p of Object.keys(SKIN_MM) as (keyof typeof SKIN_MM)[]) expect(SKIN_MM[p]).toBe(ARMOUR[p].mm);
  });

  it('packs 4 texels a mark: place and size, normal and kind+part, far end and depth, glow, weathering, harm, hits', () => {
    const h = packetHolder();
    testMark(h, 'cut', 'radiators', 0);
    const out = new Float32Array(MAX_MARKS * MARK_TEXELS * 4);
    expect(packMarkTexels(h.list, 1, out)).toBe(1);
    const m = h.list[0];
    expect(out[0]).toBeCloseTo(m.at.x, 4);
    expect(out[7]).toBe(3 + 16 * 1); // cut, radiators
    expect(out[8]).toBeCloseTo(m.to!.x, 4);
    expect(out[12]).toBeGreaterThan(GLOW_ON); // just cut: hot
    expect(out[16 + 7]).toBe(15); // the next slot empty
  });

  it('cooling is the exact radiative law: from 900 K to dark in about 30 s for a 1.5 mm panel, 1.5 min for 5 mm', () => {
    const m = (mm: number): Mark => ({ kind: 'cut', part: 'radiators', at: vec3(), n: vec3(0, 0, 1), size: 0.1, energy: 0, t: 0, harm: 0, glow: 900, cool: coolRate(mm) });
    const darkAt = (x: Mark) => { let t = 0; while (glowAt(x, t) > GLOW_ON) t += 0.5; return t; };
    expect(darkAt(m(SKIN_MM.radiators))).toBeGreaterThan(25);
    expect(darkAt(m(SKIN_MM.radiators))).toBeLessThan(35);
    expect(darkAt(m(5)) / 60).toBeGreaterThan(1.2);
    expect(darkAt(m(5)) / 60).toBeLessThan(1.8);
    // In one step or many: the same.
    const x = m(5);
    expect(glowAt(x, 40)).toBeCloseTo(glowAt({ ...x, glow: glowAt(x, 20), t: 20 }, 40), 9);
  });
});
