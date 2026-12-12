// The weapons panel (stage P2): its body without a DOM, the damage estimate, the key and the touch button.
// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { combatHtml, estimateParts, fmtOdds, type CombatView } from './combat';
import { IDLE_CONTEXT, tableKeys, touchButtons } from './controlsdata';
import { soundParts } from '../sim/damage';

const view = (o: Partial<CombatView> = {}): CombatView => ({
  armed: true, targets: [{ id: 'hulk:1', name: 'Hulk 1', range: 30e3, closing: 0.2, what: 'derelict hulk' }], target: 'hulk:1', range: 30e3, closing: 0.2, aim: 'radiators',
  weapons: [
    { kind: 'laser', name: 'Lasers x2', count: 2, ready: true, odds: 1, time: 6, ammo: null, firing: true, why: '' },
    { kind: 'coilgun', name: 'Coilgun', count: 1, ready: true, odds: 1e-4, time: 0, ammo: 400, firing: false, why: '' },
  ],
  heat: { fill: 0.4, limit: 0.95, radiators: 1, folded: false }, seen: estimateParts(soundParts(), 30e3, 1), firing: true, auto: false, engaged: true, log: ['Slug hit Hulk 1: drive (125 MJ)'], note: '',
  ...o,
});

describe('the weapons panel', () => {
  it('shows the target, each weapon with its odds, the heat bar and her damage', () => {
    const h = combatHtml(view());
    expect(h).toContain('Hulk 1');
    expect(h).toContain('Lasers x2');
    expect(h).toContain('<b>FIRING</b>');
    expect(h).toContain('1 in 10,000');
    expect(h).toContain('HEAT');
    expect(h).toContain('HER DAMAGE');
    expect(h).toContain('Radiators 100%');
    expect(combatHtml(view({ armed: false }))).toContain('No weapons fitted');
  });

  it('makes out her damage only as well as range and sensors allow', () => {
    const p = soundParts();
    p.radiators = 0.43;
    const near = estimateParts(p, 10e3, 1).find((x) => x.id === 'radiators')!;
    const far = estimateParts(p, 3e6, 0.5).find((x) => x.id === 'radiators')!;
    expect(near.step).toBeLessThan(far.step);
    expect(Math.abs(near.est - 0.43)).toBeLessThanOrEqual(near.step / 2 + 1e-9);
    expect(fmtOdds(0.999)).toBe('sure');
    expect(fmtOdds(0)).toBe('none');
  });

  it('has its key in the controls table and the manual, and a touch button when armed', () => {
    expect(tableKeys().has('9')).toBe(true);
    const manual: string = readFileSync(new URL('../../public/manual/manual.html', import.meta.url), 'utf8');
    expect(manual).toMatch(/<td class="k"><kbd>9<\/kbd><\/td><td>weapons/);
    expect(manual).toContain('id="weapons"');
    expect(touchButtons(IDLE_CONTEXT).some((b) => b.key === '9')).toBe(false);
    expect(touchButtons({ ...IDLE_CONTEXT, armed: true }).some((b) => b.key === '9')).toBe(true);
  });
});
