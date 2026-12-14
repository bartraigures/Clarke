// Other ships (docs/npcs.md stages N0 and N1): the class table, the fleet,
// voyage records, the event queue and its effect on the markets.
import { beforeAll, describe, expect, it } from 'vitest';
import { SOL } from './sol';
import { System, type Body } from './system';
import { MIDBAY } from './surface';
import { systemSites, siteMarket } from './worldground';
import {
  addSites, bestTrades, buy, caloricCost, createEconomy, listPrice, marketView, restore, sell, snapshot, tripFuel, GOODS,
  type Economy,
} from './trade';
import { NPC_CLASSES, NPC_CLASS_IDS, npcPropellant } from './npcclass';
import { SHIP_CLASSES } from './shipclass';
import { Traffic, solPorts, LINES } from './traffic';
import { safeRadius, segPos, stateIn, type Port } from './legestimate';

const DAY = 86400, YEAR = 365.25 * DAY;
const T0 = 26 * YEAR; // about 2026

let ports: (sys: System) => Port[];
let markets: ReturnType<typeof siteMarket>[];
beforeAll(() => {
  const bases = systemSites({ defs: SOL });
  markets = bases.map((b) => siteMarket(b, SOL));
  ports = (sys) => solPorts(sys, [MIDBAY, ...bases]);
});

function world(t = T0, opts: { cargoScale?: number } = {}) {
  const sys = new System(SOL);
  const econ = createEconomy();
  addSites(econ, markets);
  const box = { econ };
  const traffic = new Traffic({ sys, ports: ports(sys), econ: () => box.econ, t, ...opts });
  return { sys, econ, traffic, box };
}

const rootOf = (b: Body) => { let r = b; while (r.parent) r = r.parent; return r; };

describe('N0: classes for other ships', () => {
  it('gives every class mass, hold, tanks and drive, with naval names only', () => {
    const naval = new Set(['Packet', 'Hoy', 'Pinnace', 'Lighter', 'Brig', 'Transport', 'Sloop', 'Cutter']);
    for (const id of NPC_CLASS_IDS) {
      const c = NPC_CLASSES[id];
      expect(naval.has(c.name), c.name).toBe(true);
      expect(c.dryTonnes).toBeGreaterThan(0);
      expect(c.holdTonnes).toBeGreaterThan(0);
      expect(c.tank.dvCapacity).toBeGreaterThan(0);
      expect(c.tank.exhaustVelocity).toBeGreaterThan(0);
      expect(c.accel).toBeGreaterThan(0);
      expect(npcPropellant(c)).toBeGreaterThan(0);
      expect(c.model in NPC_CLASSES).toBe(true);
    }
    // The NPC Packet is the player's Packet: one table.
    expect(NPC_CLASSES.packet.dryTonnes).toBe(SHIP_CLASSES.packet.dryTonnes);
    expect(NPC_CLASSES.packet.holdTonnes).toBe(SHIP_CLASSES.packet.holdTonnes);
    expect(NPC_CLASSES.packet.tank).toEqual(SHIP_CLASSES.packet.tank);
    // NPC-only classes are not for sale at the yards: since stage P3 the player flies them only as prizes, on the same figures.
    for (const id of ['brig', 'transport', 'sloop', 'cutter'] as const) {
      expect(SHIP_CLASSES[id].prizeOnly).toBeTruthy();
      expect(SHIP_CLASSES[id].dryTonnes).toBe(NPC_CLASSES[id].dryTonnes);
      expect(SHIP_CLASSES[id].accel).toBe(NPC_CLASSES[id].accel);
      expect(SHIP_CLASSES[id].tank.dvCapacity).toBe(NPC_CLASSES[id].tank.dvCapacity);
      expect(SHIP_CLASSES[id].crew).toBe(NPC_CLASSES[id].crew);
    }
  });
});

describe('N1: the fleet', () => {
  it('has about 400 named ships on real ports, from the seed alone', () => {
    const { traffic } = world();
    expect(traffic.ships.length).toBe(400);
    const names = new Set(traffic.ships.map((s) => s.name));
    expect(names.size).toBe(400);
    // No sister ships with numbers: every name stands on its own.
    for (const nm of names) expect(nm).not.toMatch(/\d/);
    const count: Record<string, number> = {};
    for (const s of traffic.ships) {
      count[`${s.role} ${NPC_CLASSES[s.cls].name}`] = (count[`${s.role} ${NPC_CLASSES[s.cls].name}`] ?? 0) + 1;
      expect(s.slot).toBeGreaterThan(DAY);
      expect(s.ports.length).toBeGreaterThanOrEqual(2);
      expect(LINES[s.line]).toBeTruthy();
    }
    console.log('Sol traffic:', count);
    // The same seed, the same fleet; another seed, other names and phases.
    const again = world().traffic;
    expect(again.ships.map((s) => `${s.name}/${s.phase}`)).toEqual(traffic.ships.map((s) => `${s.name}/${s.phase}`));
    const sys = new System(SOL);
    const other = new Traffic({ sys, ports: ports(sys), econ: () => createEconomy(), t: T0, seed: 7 });
    expect(other.ships.map((s) => s.name)).not.toEqual(traffic.ships.map((s) => s.name));
  });

  it('is under way at once: some in port, many mid-voyage, nothing replayed', () => {
    const { traffic } = world();
    let port = 0, way = 0, burning = 0;
    for (const s of traffic.ships) {
      const w = traffic.where(s, T0);
      if (w.state === 'port') port++; else way++;
      if (w.burning) burning++;
    }
    console.log(`at the start: ${port} in port, ${way} under way, ${burning} burning`);
    expect(port).toBeGreaterThan(60);
    expect(way).toBeGreaterThan(120);
    expect(traffic.stats.events).toBe(0);
  });
});

describe('N1: voyage records', () => {
  it('keeps every position continuous, out of the worlds, and lands each arc on its mark', () => {
    const { traffic } = world();
    let worst = 0, checked = 0, arcs = 0, fallbacks = 0, worstCor = 0, inside = 0, kinds = new Set<string>();
    const d = 1e-3;
    for (const s of traffic.ships.filter((_, i) => i % 3 === 0)) {
      for (let k = 0; k < 3; k++) {
        const v = traffic.voyage(s, traffic.slotAt(s, T0) + k);
        if (!v) continue;
        kinds.add(v.timing.mode);
        const segs = traffic.path(v);
        const joins = [v.timing.depart, v.timing.arrive, ...segs.map((x) => x.t1)];
        for (const tb of joins) {
          const a = traffic.absolute(s, tb - d), b = traffic.absolute(s, tb + d);
          const jump = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
          worst = Math.max(worst, jump);
          checked++;
        }
        for (const seg of segs) {
          if (seg.k === 'arc') { arcs++; worstCor = Math.max(worstCor, Math.hypot(seg.cor.x, seg.cor.y, seg.cor.z)); }
          else if (!seg.polar && v.timing.mode === 'economy') fallbacks++;
          for (let j = 0; j <= 20; j++) {
            const t = seg.t0 + ((seg.t1 - seg.t0) * j) / 20;
            const r = segPos(seg, t);
            // Never below the world's surface (or the field's own ground, which may lie lower).
            const ends = [traffic.ports[v.from], traffic.ports[v.to]].filter((p) => p.kind !== 'station' && p.body === seg.frame).map((p) => p.ground);
            if (Math.hypot(r.x, r.y, r.z) < Math.min(seg.frame.def.radius, ...ends) * 0.9999) inside++;
          }
        }
      }
    }
    console.log(`${checked} joins: worst jump ${worst.toFixed(1)} m over ${2 * d} s; ${arcs} arcs, worst end correction ${worstCor.toFixed(1)} m; ${fallbacks} economy legs blended; modes ${[...kinds]}`);
    // A ship at up to 1,000 km/s moves 2 km in 2 ms; a break would be thousands of km.
    expect(worst).toBeLessThan(2500);
    expect(worstCor).toBeLessThan(5e5);
    expect(inside).toBe(0);
    expect(kinds.size).toBe(3);
  });

  it('flies a liner out of Earth, across to Mars and into Mars Roads in a believable time', () => {
    const { traffic, sys } = world();
    const s = traffic.ships.find((x) => x.role === 'liner' && traffic.ports[x.ports[0]].id === 'highdock' && traffic.ports[x.ports[1]].id === 'marsroads')!;
    let n = traffic.slotAt(s, T0);
    let v = traffic.voyage(s, n);
    while (!v || traffic.ports[v.from].id !== 'highdock') v = traffic.voyage(s, ++n);
    const days = (v.timing.arrive - v.timing.depart) / DAY;
    const frames = v.timing.frames!.map((f) => f.def.id);
    console.log(`${s.name}: High Dock to Mars Roads in ${days.toFixed(0)} days, ${(v.timing.dv / 1000).toFixed(1)} km/s, frames ${frames.join(' > ')}, cargo ${v.cargo.map((l) => `${l.units} ${l.good}`).join(', ')}`);
    expect(frames).toEqual(['earth', 'sun', 'mars']);
    expect(days).toBeGreaterThan(90);
    expect(days).toBeLessThan(500);
    expect(v.timing.dv).toBeLessThan(40e3);
    // Starts at High Dock, ends at Mars Roads.
    const hd = sys.get('highdock'), mr = sys.get('marsroads');
    const p0 = traffic.absolute(s, v.timing.depart + 1), p1 = traffic.absolute(s, v.timing.arrive - 1);
    const h = stateIn(hd, rootOf(hd), v.timing.depart + 1), m = stateIn(mr, rootOf(mr), v.timing.arrive - 1);
    expect(Math.hypot(p0.x - h.x, p0.y - h.y, p0.z - h.z)).toBeLessThan(50e3);
    expect(Math.hypot(p1.x - m.x, p1.y - m.y, p1.z - m.z)).toBeLessThan(50e3);
  });

  it('keeps fast legs clear of the worlds they leave', () => {
    const { traffic } = world();
    let worst = Infinity;
    for (const s of traffic.ships.filter((x) => x.mode === 'fast')) {
      for (let k = 0; k < 4; k++) {
        const v = traffic.voyage(s, traffic.slotAt(s, T0) + k);
        if (!v) continue;
        for (const seg of traffic.path(v)) {
          if (seg.k !== 'blend' || seg.polar) continue;
          for (let j = 0; j <= 200; j++) {
            const t = seg.t0 + ((seg.t1 - seg.t0) * j) / 200;
            const r = segPos(seg, t);
            for (const b of seg.avoid ?? []) {
              const c = b === seg.frame ? { x: 0, y: 0, z: 0 } : stateIn(b, seg.frame, t);
              worst = Math.min(worst, Math.hypot(r.x - c.x, r.y - c.y, r.z - c.z) / safeRadius(b));
            }
          }
        }
      }
    }
    expect(worst).toBeGreaterThan(0.999);
  });
});

describe('N1: events and markets', () => {
  it('gives the same history at any warp: x10, x10,000, x10,000,000, one step, and running behind', () => {
    const span = 40 * DAY;
    const run = (step: number, budget = Infinity) => {
      const w = world();
      for (let t = T0; t < T0 + span; t += step) w.traffic.advance(Math.min(t + step, T0 + span), budget);
      w.traffic.advance(T0 + span);
      return { econ: JSON.stringify(snapshot(w.econ)), stats: JSON.stringify(w.traffic.stats) };
    };
    const big = run(span);
    expect(JSON.parse(big.stats).events).toBeGreaterThan(1000);
    for (const step of [1e7 / 60, 1e4 / 60, 3 * DAY + 0.37]) expect(run(step)).toEqual(big);
    // A tiny budget: the queue runs behind the clock and catches up; the same in the end.
    expect(run(1e7 / 60, 0.002)).toEqual(big);
    // x10 for a few hours, against one step.
    const a = world(), b = world();
    for (let t = T0; t < T0 + 6 * 3600; t += 10 / 60) a.traffic.advance(t);
    a.traffic.advance(T0 + 6 * 3600);
    b.traffic.advance(T0 + 6 * 3600);
    expect(JSON.stringify(snapshot(a.econ))).toBe(JSON.stringify(snapshot(b.econ)));
  });

  it('applies the same events whenever the markets were last looked at', () => {
    const a = world(), b = world();
    for (let t = T0; t < T0 + 30 * DAY; t += 0.5 * DAY) {
      // The player opens a market view now and then (it brings stock forward to now).
      a.traffic.advance(t, 0.001);
      marketView(a.econ, 'highdock', t);
      marketView(a.econ, 'tranquil', t);
      b.traffic.advance(t);
    }
    a.traffic.advance(T0 + 30 * DAY);
    b.traffic.advance(T0 + 30 * DAY);
    for (const id of ['highdock', 'tranquil', 'marsroads', 'midbay']) {
      const va = marketView(a.econ, id, T0 + 30 * DAY)!, vb = marketView(b.econ, id, T0 + 30 * DAY)!;
      va.lines.forEach((l, i) => expect(l.mid).toBeCloseTo(vb.lines[i].mid, 6));
    }
  });

  it('saves a few dozen bytes and carries on from a load exactly as without one', () => {
    const a = world();
    a.traffic.advance(T0 + 50 * DAY);
    const b = world();
    b.traffic.advance(T0 + 20 * DAY);
    const save = JSON.stringify({ economy: snapshot(b.econ), traffic: b.traffic.snapshot() });
    const loaded = JSON.parse(save);
    const c = world(T0 + 20 * DAY);
    c.box.econ = restore(loaded.economy);
    addSites(c.box.econ, markets);
    c.traffic.load(loaded.traffic, T0 + 20 * DAY);
    c.traffic.advance(T0 + 50 * DAY);
    expect(JSON.stringify(snapshot(c.box.econ))).toBe(JSON.stringify(snapshot(a.econ)));
    const npcPart = JSON.stringify(b.traffic.snapshot()).length;
    console.log(`save: traffic ${npcPart} bytes, economy ${JSON.stringify(snapshot(b.econ)).length} bytes`);
    expect(npcPart).toBeLessThan(300);
    expect(save.length).toBeLessThan(300e3);
    // An old save with no traffic: the fleet starts from the load time.
    const d = world(T0);
    d.traffic.load(undefined, T0 + 20 * DAY);
    expect(d.traffic.done).toBe(T0 + 20 * DAY);
  });

  it('starts again rather than replaying years after a long absence', () => {
    const { traffic } = world();
    const n = traffic.advance(T0 + 5 * YEAR);
    expect(traffic.done).toBe(T0 + 5 * YEAR);
    expect(n).toBeLessThan(30000);
  });

  it('lists arrivals and departures at a station', () => {
    const { traffic } = world();
    const board = traffic.board('highdock', T0 + 10 * DAY);
    console.log(board.slice(0, 12).map((l) => `${l.kind.padEnd(8)} ${l.ship.name.padEnd(18)} ${l.other.name.padEnd(16)} ${((l.t - T0 - 10 * DAY) / DAY).toFixed(2)} d`).join('\n'));
    expect(board.some((l) => l.kind === 'inbound')).toBe(true);
    expect(board.some((l) => l.kind === 'in port')).toBe(true);
    for (const l of board) if (l.kind !== 'outbound') expect(l.t).toBeGreaterThanOrEqual(T0 + 10 * DAY);
  });

  it('fills most of a hold with a few goods, moving the markets by only a share of it', () => {
    const { traffic } = world();
    const mass = (g: string) => GOODS.find((x) => x.id === g)!.unitMass;
    let laden = 0, full = 0, partShare = 0, carried = 0;
    for (const s of traffic.ships) {
      if (s.role !== 'liner' && s.role !== 'tramp' && s.role !== 'tow') continue;
      for (let n = 0; n < 6; n++) {
        const v = traffic.voyage(s, Math.floor((T0 - s.phase) / s.slot) + n);
        if (!v || !v.cargo.length) continue;
        const hold = s.role === 'tow' ? 400 : NPC_CLASSES[s.cls].holdTonnes;
        const tonnes = v.cargo.reduce((m, l) => m + l.units * mass(l.good), 0);
        expect(v.cargo.length).toBeLessThanOrEqual(3);
        for (const l of v.cargo) { expect(l.market).toBeGreaterThanOrEqual(0); expect(l.market).toBeLessThanOrEqual(l.units); }
        laden++;
        if (tonnes >= 0.6 * hold) full++;
        carried += tonnes;
        partShare += v.cargo.reduce((m, l) => m + l.market * mass(l.good), 0);
      }
    }
    console.log(`Laden passages: ${laden}, ${((100 * full) / laden).toFixed(0)}% at 60% of hold or more; market share of tonnage ${((100 * partShare) / carried).toFixed(1)}%`);
    expect(full / laden).toBeGreaterThan(0.9);
  });

  it('costs well under half a millisecond a frame, even at x10,000,000', () => {
    const { traffic } = world();
    traffic.advance(T0 + 30 * DAY); // warm up
    const t1 = T0 + 30 * DAY;
    const rows: string[] = [];
    let at7 = 0;
    for (const [warp, fps] of [[1e5, 60], [1e6, 60], [1e7, 120], [1e7, 60]] as const) {
      const step = warp / fps, frames = Math.min(4000, Math.floor((200 * DAY) / step));
      const w = world(t1).traffic;
      const start = performance.now();
      for (let f = 1; f <= frames; f++) w.advance(t1 + f * step);
      const ms = (performance.now() - start) / frames;
      rows.push(`x${warp.toExponential(0)} at ${fps} fps: ${ms.toFixed(3)} ms a frame (${(w.stats.events / frames).toFixed(1)} events)`);
      if (warp === 1e7 && fps === 120) at7 = ms;
    }
    // Positions for the ships near the eye: forty a frame.
    const ships = traffic.ships.filter((_, i) => i % 10 === 0);
    const start = performance.now();
    for (let f = 0; f < 200; f++) for (const s of ships) traffic.where(s, t1 + f * 60);
    const pos = (performance.now() - start) / 200;
    rows.push(`positions of ${ships.length} ships: ${pos.toFixed(3)} ms a frame`);
    console.log(rows.join('\n'));
    expect(at7).toBeLessThan(0.5);
    expect(pos).toBeLessThan(0.3);
  });
});

// ------------------------------------------------------------------ the 20-year balance test

/**
 * The trading benchmark of mining.test.ts (High Dock and Port Tranquil on
 * Economy legs, 5 days a leg and 2 in port, the best single cargo each time,
 * fuel paid, 120 days, profit banked so the purse stays at 25,000 cr), run in
 * an economy whose other ships keep sailing (advanced in step with the
 * player's trades) or in one without them.
 */
function tradingPerDay(econ: Economy, t0: number, purse: number, traffic: Traffic | null): number {
  let t = t0, at = 'highdock', banked = 0;
  econ.account.credits = purse;
  const leg = 5 * DAY, dv = 4e3;
  while (t < t0 + 120 * DAY) {
    banked += econ.account.credits - purse;
    econ.account.credits = purse;
    const to = at === 'highdock' ? 'tranquil' : 'highdock';
    traffic?.advance(t);
    const i = bestTrades(econ, at, to, t, t + leg, { credits: econ.account.credits - 100, limit: 1 })[0];
    econ.account.credits -= caloricCost(econ, at, t, tripFuel(dv, i ? i.tonnes : 0).caloricTonnes);
    if (i) buy(econ, at, i.good, i.units, t);
    t += leg;
    traffic?.advance(t);
    if (i) sell(econ, to, i.good, i.units, t);
    at = to;
    t += 2 * DAY;
  }
  banked += econ.account.credits - purse;
  return banked / ((t - t0) / DAY);
}

describe('N1: twenty years of traffic', () => {
  it('keeps prices sane and the player\'s best loop at 70-110% of today\'s', () => {
    const { econ, traffic } = world();
    const ids = [...econ.sites.keys()].filter((id) => econ.sites.get(id)!.system === 'sol' && !econ.sites.get(id)!.carrier);
    // Per market and good: the longest spell outside 0.4-2.5x base, and empty.
    const out = new Map<string, number>(), empty = new Map<string, number>();
    const longest = { out: 0, empty: 0, outWhat: '', emptyWhat: '' };
    let lo = Infinity, hi = 0, loWhat = '', hiWhat = '';
    let devMax = 0, devWhat = '';
    const sample = 5 * DAY;
    const epochs = [1, 5, 10, 15, 19.5].map((y) => T0 + y * YEAR);
    const loops: string[] = [];
    const ratios: number[] = [];
    let next = 0;
    const t0 = performance.now();
    for (let t = T0; t <= T0 + 20 * YEAR; t += sample) {
      traffic.advance(t);
      for (const id of ids) {
        const v = marketView(econ, id, t)!;
        v.lines.forEach((l, gi) => {
          if (!l.traded || GOODS[gi].ore && l.eqStock === 0) return;
          const key = `${id}/${l.good}`;
          const r = l.mid / GOODS[gi].base;
          if (r < lo) { lo = r; loWhat = key; }
          if (r > hi) { hi = r; hiWhat = key; }
          // NPC effect alone: against the same market with its stock at equilibrium.
          const eq = listPrice(econ, id, l.good, t)!;
          const dev = l.mid / ((eq.buy + eq.sell) / 2);
          if (Math.abs(Math.log(dev)) > Math.abs(Math.log(devMax || 1))) { devMax = dev; devWhat = key; }
          const o = r < 0.4 || r > 2.5 ? (out.get(key) ?? 0) + sample : 0;
          out.set(key, o);
          if (o > longest.out) { longest.out = o; longest.outWhat = key; }
          const e = l.stock < 0.01 * l.eqStock ? (empty.get(key) ?? 0) + sample : 0;
          empty.set(key, e);
          if (e > longest.empty) { longest.empty = e; longest.emptyWhat = key; }
        });
      }
      if (next < epochs.length && t >= epochs[next]) {
        // The player's loop now, in this economy (a copy, its own ships sailing on), against today's model alone.
        const copy = restore(snapshot(econ));
        addSites(copy, markets);
        const sys = new System(SOL);
        const live = new Traffic({ sys, ports: ports(sys), econ: () => copy, t });
        const withNpc = tradingPerDay(copy, t, 25_000, live);
        const plain = createEconomy();
        addSites(plain, markets);
        const without = tradingPerDay(plain, t, 25_000, null);
        ratios.push(withNpc / without);
        loops.push(`  ${(2000 + t / YEAR).toFixed(1)}: ${withNpc.toFixed(0)} cr/day with traffic, ${without.toFixed(0)} without (${((100 * withNpc) / without).toFixed(0)}%)`);
        next++;
      }
    }
    const secs = (performance.now() - t0) / 1000;
    console.log(`Twenty years of Sol traffic (${secs.toFixed(1)} s headless): ${traffic.stats.events} events, ${traffic.stats.voyages} voyages, ` +
      `${(traffic.stats.landed / 20).toFixed(0)} units landed a year, ${(traffic.stats.caloric / 20).toFixed(0)} t caloric bought a year, ` +
      `${((100 * traffic.stats.short) / Math.max(1, traffic.stats.loaded + traffic.stats.short)).toFixed(2)}% of loadings short, ${traffic.stats.fallbacks} economy plans flown fast\n` +
      `  prices ${lo.toFixed(2)}x (${loWhat}) to ${hi.toFixed(2)}x (${hiWhat}) of base; largest move by traffic ${devMax.toFixed(2)}x (${devWhat})\n` +
      `  longest outside 0.4-2.5x base: ${(longest.out / DAY).toFixed(0)} days (${longest.outWhat}); longest nearly empty: ${(longest.empty / DAY).toFixed(0)} days (${longest.emptyWhat})\n` +
      `The best loop (High Dock - Port Tranquil, 25,000 cr):\n${loops.join('\n')}`);
    expect(longest.out).toBeLessThanOrEqual(28 * DAY);
    expect(longest.empty).toBeLessThanOrEqual(14 * DAY);
    expect(devMax).toBeGreaterThan(1 / 1.6);
    expect(devMax).toBeLessThan(1.6);
    for (const r of ratios) {
      expect(r).toBeGreaterThan(0.7);
      expect(r).toBeLessThan(1.1);
    }
  });
});
