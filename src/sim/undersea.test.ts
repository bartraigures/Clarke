import { describe, expect, it } from 'vitest';
import { SOL } from './sol';
import { systemSites } from './worldground';
import { rideTime, wellOf, type Well } from './well';
import { STEP, advanceSmack, wellWater, type WaterEnv } from './hydro';
import { qrotate } from './quat';
import { vec3 } from './kepler';
import {
  PHORCYS_CLASS, Undersea, panelView, collarMouth, emptyUnderSave, helmControls, helmLines, bellLines, readUnderSave, skirtOffset, poolPose, type SmackUnit,
} from './undersea';
import { MIGRATIONS } from '../save';

const sites = systemSites({ defs: SOL });
const wells = new Map<string, Well>();
for (const s of sites.filter((x) => x.kind === 'well')) {
  const d = SOL.find((x) => x.id === s.body)!;
  wells.set(s.id, wellOf(s, d, d.ocean!, SOL));
}
const envs = new Map<string, WaterEnv>();
const envOf = (w: Well) => envs.get(w.id) ?? (envs.set(w.id, wellWater(w, SOL.find((d) => d.id === w.body)!)), envs.get(w.id)!);
const fresh = () => new Undersea((id) => wells.get(id), envOf);
const wellOn = (body: string) => [...wells.values()].find((w) => w.body === body)!;

/** Step the one at the helm (as main.ts's oceanTick does) to time t, with the keys held. */
function fly(u: Undersea, k: SmackUnit, t0: number, t1: number, held: string[] | ((t: number) => string[])) {
  const w = wells.get(k.well)!, env = envOf(w);
  for (let t = t0; t < t1 - 1e-9; t += 0.5) {
    helmControls(k, new Set(typeof held === 'function' ? held(t) : held));
    advanceSmack(env, k.s, k.c, t + 0.5);
    u.tick(t + 0.5);
  }
  return t1;
}

/** Where her skirt's rim is against a collar's mouth: east and north of it, across and below, m. */
function rimGap(k: SmackUnit, w: Well) {
  const sk = qrotate(k.s.q, skirtOffset(), vec3());
  const m = collarMouth(w, w.station.collars[0]);
  const ex = k.s.p.x + sk.x - m.x, ey = k.s.p.y + sk.y - m.y;
  return { ex, ey, across: Math.hypot(ex, ey), below: m.z - (k.s.p.z + sk.z) };
}

/** Keys a player might hold to bring her rim up under collar C1 (she lies heading east, as she was launched). */
function helmsman(k: SmackUnit, w: Well): string[] {
  const g = rimGap(k, w), v = qrotate(k.s.q, k.s.v, vec3());
  const fwd = qrotate(k.s.q, vec3(1, 0, 0), vec3()), pitch = Math.asin(fwd.z) * 180 / Math.PI;
  const cl = (x: number, a: number) => Math.max(-a, Math.min(a, x));
  const keys: string[] = [];
  k.throttle = Math.round(cl(-0.06 * g.ex - 0.8 * v.x, 0.25) * 100) / 100;
  const vy = cl(-0.1 * g.ey, 0.3);
  if (v.y < vy - 0.04) keys.push('j'); else if (v.y > vy + 0.04) keys.push('l');
  const vz = cl(0.08 * (g.below - 1), 0.35);
  if (v.z < vz - 0.04) keys.push('i'); else if (v.z > vz + 0.04) keys.push('k');
  if (pitch > 1.5) keys.push('w'); else if (pitch < -1.5) keys.push('s');
  return keys;
}

describe('the smack in play (O4): land, bell down, hire, launch, dive, dock, bell up, save', () => {
  for (const body of ['enceladus', 'europa']) {
    it(`the whole round at ${body}'s well`, () => {
      const w = wellOn(body);
      const u = fresh();
      let t = 1000;
      // Aboard the ship, not at the head: no bell.
      expect(u.ride(w, 'under', t, false)).toMatch(/Land at/);
      // Landed at the head: down to the station.
      expect(u.ride(w, 'under', t, true)).toBeNull();
      expect(u.place).toEqual({ at: 'bell', well: w.id, to: 'under', calling: null });
      expect(u.warpCap()).toBe(100);
      expect(bellLines(w, u.bellFor(w), u.place as any, t + 60)[0]).toMatch(/BELL/);
      const T = rideTime(w, 'head', 'under');
      u.tick(t + T / 2);
      expect(u.place.at).toBe('bell');
      t += T + 1;
      expect(u.tick(t).join()).toMatch(/Under/);
      expect(u.place).toEqual({ at: 'stop', well: w.id, stop: 'under' });

      // The yard: not enough for a purchase; hire instead.
      expect(u.buy(t, 100_000)).toMatch(/costs/);
      const k = u.hire(t, 50_000) as SmackUnit;
      expect(typeof k).toBe('object');
      expect(k.berth).toEqual({ kind: 'collar', id: 'C1' });
      expect(k.hire!.rate).toBe(PHORCYS_CLASS.hirePerDay);

      // Launch: at her helm, in the water at the collar.
      expect(u.launch(undefined, t)).toBe(k);
      expect(u.place).toEqual({ at: 'helm', well: w.id, smack: k.id });
      expect(k.berth).toBeNull();
      // Dive: vertical thrusters down for 40 s.
      const z0 = k.s.p.z;
      t = fly(u, k, t, t + 40, ['k']);
      expect(k.s.p.z).toBeLessThan(z0 - 5);
      expect(helmLines(envOf(w), w, k, t).join('\n')).toMatch(/PHORCYS.*bar[\s\S]*crush[\s\S]*speed[\s\S]*ballast[\s\S]*collar C1/);
      // A dock now is refused: too far below the collar.
      expect(u.dock(t)).toMatch(/Not yet: bring her docking skirt/);
      // Back up under the collar by hand on the keys (a simple helmsman: thrusters for up and across, the pump-jet
      // for along, the planes to keep her level; she pitches as she heaves, more so in weak gravity).
      u.trim();
      t = fly(u, k, t, t + 300, () => helmsman(k, w));
      const g = rimGap(k, w);
      expect(g.across).toBeLessThan(4);
      expect(g.below).toBeLessThan(6);
      // Dock: the guides draw her in; then she is berthed and the player steps into the station.
      const said = u.dock(t);
      expect(said).toMatch(/guides have her/);
      expect(u.dock(t)).toMatch(/guides have her/);
      t += k.haul!.T + 1;
      expect(u.tick(t).join()).toMatch(/berthed at collar C1/);
      expect(k.berth).toEqual({ kind: 'collar', id: 'C1' });
      expect(u.place).toEqual({ at: 'stop', well: w.id, stop: 'under' });
      expect(rimGap(k, w).below).toBeCloseTo(0, 6);

      // Save and load while at the station.
      const snap = JSON.parse(JSON.stringify(u.snapshot(t)));
      const u2 = fresh();
      u2.restore(snap, t);
      expect(u2.place).toEqual(u.place);
      expect(u2.smacks.map((x) => [x.id, x.berth, x.hire])).toEqual(u.smacks.map((x) => [x.id, x.berth, x.hire]));
      expect(u2.smacks[0].s.p.z).toBeCloseTo(k.s.p.z, 9);

      // Hand her back (two days' hire) and ride up: aboard the ship again.
      expect(u2.sell(k.id, t + 1.5 * 86400)).toBe(-2 * PHORCYS_CLASS.hirePerDay);
      expect(u2.ride(w, 'head', t, false)).toBeNull();
      t += rideTime(w, 'under', 'head') + 1;
      expect(u2.tick(t).join()).toMatch(/back aboard/);
      expect(u2.place).toEqual({ at: 'ship' });
      expect(u2.warpCap()).toBe(Infinity);
    });
  }

  it('saves at the helm and in the bell, and carries on from there', () => {
    const w = wellOn('enceladus');
    const u = fresh();
    let t = 0;
    u.ride(w, 'under', t, true);
    t += rideTime(w, 'head', 'under') + 1;
    u.tick(t);
    const k = u.buy(t, 1e6) as SmackUnit;
    expect(typeof k).toBe('object');
    u.launch(k.id, t);
    k.throttle = 0.4;
    k.lamps = 'dim';
    t = fly(u, k, t, t + 20, ['w']);
    const snap = JSON.parse(JSON.stringify(u.snapshot(t)));
    const u2 = fresh();
    u2.restore(snap, t);
    expect(u2.place).toEqual({ at: 'helm', well: w.id, smack: k.id });
    const k2 = u2.helm()!;
    expect(k2.throttle).toBe(0.4);
    expect(k2.lamps).toBe('dim');
    expect(k2.s.p).toEqual(k.s.p);
    // Both carry on the same.
    fly(u, k, t, t + 10, []);
    fly(u2, k2, t, t + 10, []);
    expect(k2.s.p.x).toBeCloseTo(k.s.p.x, 9);
    expect(k2.s.t).toBe(k.s.t);
    // In the bell mid-ride.
    const v = fresh();
    v.ride(w, 'under', 0, true);
    const mid = JSON.parse(JSON.stringify(v.snapshot(120)));
    const v2 = fresh();
    v2.restore(mid, 120);
    expect(v2.place.at).toBe('bell');
    v2.tick(120 + rideTime(w, 'head', 'under'));
    expect(v2.place).toEqual({ at: 'stop', well: w.id, stop: 'under' });
  });

  it('the moon pool: a smack surfacing in the basin moors there, and the player steps into the hall; the bell comes when called', () => {
    const w = wellOn('enceladus'), env = envOf(w);
    const u = fresh();
    let t = 0;
    u.ride(w, 'under', t, true);
    t += rideTime(w, 'head', 'under') + 1;
    u.tick(t);
    const k = u.buy(t, 1e6) as SmackUnit;
    u.launch(k.id, t);
    // Put her in the basin, near the surface (as if she had dived up the shaft).
    const pose = poolPose(env, 1, 92);
    k.s.p = { ...pose.p, z: env.topZ - 3 };
    k.s.q = pose.q;
    const said = u.dock(t);
    expect(said).toMatch(/moon pool/);
    t += k.haul!.T + 1;
    u.tick(t);
    expect(k.berth?.kind).toBe('pool');
    expect(u.place).toEqual({ at: 'stop', well: w.id, stop: 'hall' });
    // The bell was left at the station: it comes up to the hall first, then takes her up.
    expect(u.ride(w, 'head', t, false)).toBeNull();
    expect(u.place).toMatchObject({ at: 'bell', calling: 'hall', to: 'head' });
    t += rideTime(w, 'hall', 'under') + 1;
    u.tick(t);
    expect(u.place).toMatchObject({ at: 'bell', calling: null, to: 'head' });
    t += rideTime(w, 'hall', 'head') + 1;
    u.tick(t);
    expect(u.place).toEqual({ at: 'ship' });
    // Back down to the hall: she launches from the pool.
    u.ride(w, 'hall', t, true);
    t += rideTime(w, 'head', 'hall') + 1;
    u.tick(t);
    expect(u.place).toEqual({ at: 'stop', well: w.id, stop: 'hall' });
    expect(u.launch(undefined, t)).toBe(k);
  });

  it('refusals: the yard only at the station, no launch from the wrong stop, docking too fast', () => {
    const w = wellOn('europa');
    const u = fresh();
    expect(u.hire(0, 1e6)).toMatch(/under-ice stations/);
    expect(u.launch(undefined, 0)).toMatch(/Be at the station/);
    u.ride(w, 'hall', 0, true);
    u.tick(1e5);
    expect(u.place).toEqual({ at: 'stop', well: w.id, stop: 'hall' });
    expect(u.buy(1e5, 1e7)).toMatch(/under-ice stations/);
    expect(u.launch(undefined, 1e5)).toMatch(/No phorcys/);
    u.ride(w, 'under', 1e5, false);
    u.tick(2e5);
    const k = u.buy(2e5, 1e7) as SmackUnit;
    u.ride(w, 'hall', 2e5, false);
    u.tick(3e5);
    expect(u.launch(undefined, 3e5)).toMatch(/is at the station/);
    u.ride(w, 'under', 3e5, false);
    u.tick(4e5);
    u.launch(k.id, 4e5);
    k.s.v = vec3(0.9, 0, 0);
    expect(u.dock(4e5)).toMatch(/slow to/);
    // Lamps cycle; throttle steps and all stop.
    expect(u.lamps()).toBe('off');
    expect(u.lamps()).toBe('dim');
    expect(u.lamps()).toBe('full');
    expect(u.throttle(0.1)).toBe(0.1);
    expect(u.throttle(0.1)).toBe(0.2);
    expect(u.throttle(null)).toBe(0);
    expect(u.trim()).toBeGreaterThan(0);
    // The bell will not leave with her at the helm.
    expect(u.ride(w, 'head', 4e5, false)).toMatch(/Dock her first/);
  });

  it('a smack lost at the helm: the player is brought into the station; a hired one is charged', () => {
    const w = wellOn('enceladus');
    const u = fresh();
    u.ride(w, 'under', 0, true);
    u.tick(1e4);
    const k = u.hire(1e4, 1e6) as SmackUnit;
    u.launch(k.id, 1e4);
    k.s.lost = 'crushed at 700 bar';
    const news = u.tick(1e4 + 1).join(' ');
    expect(news).toMatch(/lost/);
    expect(news).toMatch(/owed/);
    expect(u.place).toEqual({ at: 'stop', well: w.id, stop: 'under' });
    expect(u.smacks).toEqual([]);
  });

  it('keys at the helm: planes, rudder, thrusters, pump; shift is fine', () => {
    const u = fresh(), w = wellOn('enceladus');
    u.ride(w, 'under', 0, true);
    u.tick(1e4);
    const k = u.buy(1e4, 1e7) as SmackUnit;
    k.throttle = 0.5;
    helmControls(k, new Set(['w', 'd', 'i', 'j', 'q']));
    expect(k.c).toMatchObject({ throttle: 0.5, planes: -1, rudder: 1, heave: 1, sway: -1, pump: 1 });
    k.c.trimTo = 1000;
    helmControls(k, new Set(['s', 'e', 'shift']));
    expect(k.c.planes).toBeCloseTo(0.3);
    expect(k.c.pump).toBeCloseTo(-0.3);
    expect(k.c.trimTo).toBeNull();
    expect(STEP).toBe(1 / 32);
  });

  it('the save: an empty section, the migration from version 10, and junk dropped', () => {
    expect(readUnderSave(emptyUnderSave())).toEqual(emptyUnderSave());
    const m = MIGRATIONS[10]({ version: 10, sections: { trade: { x: 1 } } });
    expect(m.version).toBe(11);
    expect(m.sections.trade).toEqual({ x: 1 });
    expect(m.sections.oceans).toEqual(emptyUnderSave());
    expect(MIGRATIONS[10]({ version: 10 }).sections.oceans).toEqual(emptyUnderSave());
    const junk = readUnderSave({ seq: 'x', place: { at: 'helm' }, smacks: [{ id: 3 }, null, { id: 'k1', well: 'w', s: { p: 1 } }], bells: [{ well: 'a', z: 'deep' }] })!;
    expect(junk.place).toEqual({ at: 'ship' });
    expect(junk.smacks).toEqual([]);
    expect(junk.bells).toEqual([]);
    expect(readUnderSave(null)).toBeNull();
  });

  it('the panel: well head, bell, station with its yard, helm', () => {
    const w = wellOn('enceladus'), u = fresh();
    const o = (t: number, credits = 1e6, atHead: Well | null = null) => ({ t, credits, atHead, bodyName: (id: string) => id, bar: () => 3.1 });
    expect(panelView(u, o(0))).toBeNull();
    const head = panelView(u, o(0, 1e6, w))!;
    expect(head.title).toMatch(/WELL HEAD/);
    expect(head.buttons.map((b) => [b.act, b.arg])).toEqual([['bell', 'under'], ['bell', 'hall']]);
    u.ride(w, 'under', 0, true);
    expect(panelView(u, o(10))!.buttons.map((b) => b.act)).toContain('stopbell');
    u.tick(1e4);
    const st = panelView(u, o(1e4, 1000))!;
    expect(st.buttons.find((b) => b.act === 'buy')!.ok).toBe(false);
    expect(st.buttons.find((b) => b.act === 'services')).toBeTruthy();
    u.hire(1e4, 1e6);
    const st2 = panelView(u, o(1e4))!;
    expect(st2.buttons.map((b) => b.act)).toEqual(expect.arrayContaining(['launch', 'sell', 'buy', 'hire', 'bell']));
    u.launch(undefined, 1e4);
    const helm = panelView(u, o(1e4))!;
    expect(helm.buttons.filter((b) => b.act !== 'pilot').map((b) => b.act)).toEqual(['dock', 'lamps', 'trim', 'allstop']);
    // The autopilot (O5): return and dock, the moon pool, hold, follow, the shaft.
    expect(helm.buttons.filter((b) => b.act === 'pilot').map((b) => b.arg)).toEqual(['home', 'pool', 'hold', 'ceiling', 'floor', 'up']);
    expect(helm.buttons.find((b) => b.arg === 'home')!.label).toMatch(/Return and dock/);
    expect(u.autopilot({ kind: 'home', to: 'auto' }, 1e4)).toMatch(/home to/);
    const on = panelView(u, o(1e4))!;
    expect(on.buttons.find((b) => b.arg === 'off')).toBeTruthy();
    expect(on.lines.join(' ')).toMatch(/Autopilot: home/);
    expect(on.lines.join(' ')).not.toMatch(/smack/i);
  });
});

describe('the class is called Phorcys (owner, 2026-12-13)', () => {
  it('no player-visible "smack"', () => {
    expect(PHORCYS_CLASS.name).toBe('Phorcys');
    const w = wellOn('enceladus'), u = fresh();
    u.ride(w, 'under', 0, true);
    u.tick(1e4);
    const k = u.hire(1e4, 1e6) as SmackUnit;
    const texts = [k.name, JSON.stringify(panelView(u, { t: 1e4, credits: 1e6, atHead: null, bodyName: (id) => id, bar: () => 3 })), u.buy(1e4, 0) as string];
    u.launch(k.id, 1e4);
    texts.push(...helmLines(envOf(w), w, k, 1e4), JSON.stringify(panelView(u, { t: 1e4, credits: 1e6, atHead: null, bodyName: (id) => id, bar: () => 3 })));
    for (const x of texts) expect(x).not.toMatch(/smack/i);
  });
});
