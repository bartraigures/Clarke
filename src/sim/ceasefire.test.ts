// The automatic cease-fire (stage P3, owner: "do the lasers stop automatically yet? they used to stick on fire"):
// the guns stop by themselves when the aimed part is destroyed, when the target is disabled or strikes, or when she
// is gone; a full heat store holds them (as before) and says so. A deliberate new order fires again.
import { describe, expect, it } from 'vitest';
import { Fight, HEAT_HOLD_NOTE, PART_GONE, presentedSize, TICK, type CombatTarget, type HeatPort, type StateFn } from './combat';
import { elementsFromState, stateAt, vec3 } from './kepler';
import { layoutForHull, soundParts } from './damage';
import { NPC_CLASSES } from './npcclass';

const MU = 3.986004418e14, R0 = 6.771e6;
function orbiter(ahead: number): StateFn {
  const v = Math.sqrt(MU / R0);
  const el = elementsFromState(vec3(R0, 0, 0), vec3(0, v, 0), MU, 0);
  return (t, p, q) => stateAt(el, MU, t + ahead / v, p, q);
}
const cool: HeatPort = { allows: () => true, add: () => undefined };
const full: HeatPort = { allows: () => false, add: () => undefined };

function setup(heat: HeatPort = cool) {
  const b = NPC_CLASSES.brig;
  let status: 'disabled' | 'struck' | null = null;
  const tg: CombatTarget = {
    id: 'n1', name: 'Brig Hesperia', state: orbiter(20e3), parts: soundParts(), layout: layoutForHull(b.length, b.nose),
    length: b.length, size: presentedSize(b.length), jink: () => 0, pd: 0, status: () => status,
  };
  const f = new Fight({ t: 0, seed: 7, shooter: { state: orbiter(0), heat, arms: { turret1: 'laser', turret2: 'laser', spinal1: 'coilgun' } } });
  f.add(tg);
  f.target = 'n1';
  return { f, tg, set: (s: typeof status) => { status = s; } };
}

describe('automatic cease-fire', () => {
  it('stops when the aimed part is destroyed, and says so; does not move on to another part', () => {
    const { f, tg } = setup();
    f.aim = 'radiators';
    f.order({ laser: true, coilgun: true });
    f.advance(120);
    expect(tg.parts.radiators).toBeLessThanOrEqual(PART_GONE);
    expect(f.firing.laser || f.firing.coilgun || f.auto).toBe(false);
    expect(f.notices.some((n) => n.why === 'part' && /radiators destroyed/.test(n.text))).toBe(true);
    expect(f.logLines.some((l) => /cease fire/.test(l.text))).toBe(true);
    const sensors = tg.parts.sensors;
    f.advance(200);
    expect(tg.parts.sensors).toBe(sensors); // nothing else cut once stopped
  });

  it('auto mode stops too when the part goes', () => {
    const { f, tg } = setup();
    f.aim = 'radiators';
    f.order({ auto: true });
    f.advance(120);
    expect(tg.parts.radiators).toBeLessThanOrEqual(PART_GONE);
    expect(f.auto).toBe(false);
  });

  it('stops when she is disabled or strikes; a new order fires again on her (no stop for a standing state)', () => {
    const { f, tg, set } = setup();
    f.aim = 'drive';
    f.order({ laser: true });
    f.advance(1);
    set('disabled');
    f.advance(2);
    expect(f.firing.laser).toBe(false);
    expect(f.notices.at(-1)!.why).toBe('disabled');
    // A deliberate new order: she is still disabled, and the guns stay on.
    f.order({ laser: true });
    const before = tg.parts.drive;
    f.advance(4);
    expect(f.firing.laser).toBe(true);
    expect(tg.parts.drive).toBeLessThan(before);
    // Then she strikes: a change, so they stop again.
    set('struck');
    f.advance(5);
    expect(f.firing.laser).toBe(false);
    expect(f.notices.at(-1)!.why).toBe('struck');
    expect(f.notices.at(-1)!.text).toMatch(/incident/);
  });

  it('stops when the target is gone (taken, removed)', () => {
    const { f } = setup();
    f.order({ laser: true });
    f.advance(1);
    f.remove('n1', 'is taken');
    expect(f.firing.laser).toBe(false);
    expect(f.target).toBe(null);
    expect(f.notices.at(-1)).toMatchObject({ why: 'gone' });
    expect(f.notices.at(-1)!.text).toMatch(/taken/);
  });

  it('a full heat store holds the guns with the orders standing, and tells the player once', () => {
    const { f } = setup(full);
    f.order({ laser: true });
    f.advance(HEAT_HOLD_NOTE + 10 * TICK);
    expect(f.firing.laser).toBe(true);
    const heat = f.notices.filter((n) => n.why === 'heat');
    expect(heat.length).toBe(1);
    f.advance(60);
    expect(f.notices.filter((n) => n.why === 'heat').length).toBe(1);
  });

  it('is the same at any frame step (stops on the fight\'s own ticks)', () => {
    const a = setup(), b = setup();
    a.f.order({ laser: true });
    b.f.order({ laser: true });
    a.f.advance(120);
    for (let t = 0; t <= 120; t += 0.37) b.f.advance(t);
    b.f.advance(120);
    expect(b.f.notices.map((n) => n.t)).toEqual(a.f.notices.map((n) => n.t));
    expect(b.tg.parts.radiators).toBeCloseTo(a.tg.parts.radiators, 12);
  });
});
