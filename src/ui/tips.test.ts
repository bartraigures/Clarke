import { describe, expect, it } from 'vitest';
import { placeTip, resolveTip, type TipSource } from './tips';

describe('placeTip', () => {
  const VW = 1000, VH = 800;
  it('sits just below the element, left edges aligned', () => {
    const p = placeTip({ left: 100, top: 100, right: 160, bottom: 120 }, 300, 80, VW, VH);
    expect(p).toEqual({ x: 100, y: 126, below: true });
  });

  it('goes above when there is no room below', () => {
    const p = placeTip({ left: 100, top: 700, right: 160, bottom: 720 }, 300, 120, VW, VH);
    expect(p.below).toBe(false);
    expect(p.y).toBe(700 - 6 - 120);
  });

  it('keeps inside the right edge', () => {
    const p = placeTip({ left: 900, top: 100, right: 960, bottom: 120 }, 300, 80, VW, VH);
    expect(p.x).toBe(VW - 4 - 300);
  });

  it('keeps inside the window when it fits neither above nor below', () => {
    const p = placeTip({ left: -50, top: 300, right: 10, bottom: 320 }, 300, 700, VW, VH);
    expect(p.x).toBe(4);
    expect(p.y).toBeGreaterThanOrEqual(4);
    expect(p.y + 700).toBeLessThanOrEqual(VH - 4);
  });

  it('never goes off the top or left, even when larger than the window', () => {
    const p = placeTip({ left: 10, top: 10, right: 20, bottom: 20 }, 2000, 2000, VW, VH);
    expect(p.x).toBe(4);
    expect(p.y).toBe(4);
  });
});

describe('resolveTip', () => {
  const table: TipSource = (k) => ({ a: 'Alpha' } as Record<string, string>)[k];
  const dyn: TipSource = (k) => (k.startsWith('x:') ? `X ${k.slice(2)}` : null);
  it('asks each source in turn', () => {
    expect(resolveTip('a', null, [dyn, table])).toBe('Alpha');
    expect(resolveTip('x:7', null, [dyn, table])).toBe('X 7');
  });
  it('shows plain words as they stand, and nothing for an unknown key', () => {
    expect(resolveTip('Just some words', null, [table])).toBe('Just some words');
    expect(resolveTip('unknown.key', null, [table])).toBeNull();
    expect(resolveTip('', null, [table])).toBeNull();
    expect(resolveTip(undefined, null, [table])).toBeNull();
  });
});
