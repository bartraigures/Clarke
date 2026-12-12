import { describe, expect, it } from 'vitest';
import { siteAt } from '../sim/mining';
import { SOL } from '../sim/sol';
import { miningLines, type MiningView } from './mining';

const moon = SOL.find((d) => d.id === 'moon')!;
const base: MiningView = {
  bodyName: 'Moon', gear: true, yards: ['High Dock'], onPad: false, site: siteAt(moon, 3, 4), on: false,
  holdUsed: 100, holdCapacity: 300, oreAboard: 100, refinery: { name: 'Port Tranquil', value: 640 }, note: '',
};

describe('the mining panel', () => {
  it('says where to get gear when none is fitted', () => {
    const v = miningLines({ ...base, gear: false });
    expect(v.button).toBeNull();
    expect(v.lines.join('\n')).toContain('High Dock');
  });
  it('shows rock, grade, rate, hold, time to full and value, with a dig button', () => {
    const v = miningLines(base), text = v.lines.join('\n');
    for (const s of ['stony', 'grade', 't/h', '100 / 300 t', 'full in', 'Port Tranquil']) expect(text).toContain(s);
    expect(v.button).toBe('Dig');
    expect(miningLines({ ...base, on: true }).button).toBe('Stop');
    expect(miningLines({ ...base, holdUsed: 300 }).button).toBeNull();
    expect(miningLines({ ...base, onPad: true }).button).toBeNull();
  });
});
