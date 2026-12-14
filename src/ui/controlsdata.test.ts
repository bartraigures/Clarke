// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  CONTROL_GROUPS, IDLE_CONTEXT, capLabel, detectTouch, groupOrder, hintSession, relevantGroups, tableKeys, touchButtons, touchFlightPad,
  type ControlContext,
} from './controlsdata';

const src = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

/** A slice of source from a start marker to the next line that is exactly `end`. */
function slice(text: string, start: string, end: string): string {
  const a = text.indexOf(start);
  expect(a, `marker not found: ${start}`).toBeGreaterThanOrEqual(0);
  const b = text.indexOf(end, a);
  expect(b).toBeGreaterThan(a);
  return text.slice(a, b);
}

/** Every key compared against in a piece of a key handler: `key === 'x'`, `rawKey === 'X'`, `k === 'x'`. */
function keysIn(code: string): string[] {
  const out: string[] = [];
  for (const m of code.matchAll(/\b(?:key|rawKey|k)\s*===\s*'((?:\\.|[^'\\])*)'/g)) out.push(m[1].replace(/\\(.)/g, '$1').toLowerCase());
  return out;
}

describe('the controls table covers every key main.ts handles', () => {
  const main = src('../main.ts');
  const handler = slice(main, 'function pressKey(', '\n}\n');
  const surface = slice(main, 'function surfaceKey(', '\n}\n');
  const flight = main.match(/const FLIGHT_KEYS = new Set\(\[([^\]]*)\]\)/)![1];
  const mapKeys = slice(src('../render/starmap.ts'), 'key(k: string): boolean {', '\n    },');
  const handled = new Set([
    ...keysIn(handler),
    ...keysIn(surface),
    ...[...flight.matchAll(/'([^']+)'/g)].map((m) => m[1]),
    ...keysIn(mapKeys),
  ]);

  it('finds the handlers', () => {
    expect(handled.size).toBeGreaterThan(30);
    for (const k of ['g', 'u', '1', '5', 'w', 'escape', ' ', '?', 'z']) expect(handled).toContain(k);
  });

  it('lists each handled key in controlsdata.ts', () => {
    const table = tableKeys();
    const missing = [...handled].filter((k) => !table.has(k));
    expect(missing, `keys handled in main.ts but missing from CONTROL_GROUPS: ${missing.map((k) => JSON.stringify(k)).join(' ')}`).toEqual([]);
  });

  it('lists no key that nothing handles', () => {
    const extra = [...tableKeys()].filter((k) => !handled.has(k));
    expect(extra).toEqual([]);
  });
});

describe('controls table', () => {
  it('has the thirteen groups, each with entries', () => {
    expect(CONTROL_GROUPS.map((g) => g.id)).toEqual(['camera', 'time', 'nav', 'dock', 'hand', 'land', 'wing', 'rover', 'phorcys', 'mine', 'fleet', 'save', 'map']);
    for (const g of CONTROL_GROUPS) expect(g.entries.length).toBeGreaterThan(0);
  });
  it('names special caps', () => {
    expect(capLabel(' ')).toBe('Space');
    expect(capLabel('escape')).toBe('Esc');
    expect(capLabel('g')).toBe('G');
  });
});

const ctx = (o: Partial<ControlContext>): ControlContext => ({ ...IDLE_CONTEXT, ...o });

describe('group order by context', () => {
  it('idle: the usual order, nothing marked', () => {
    expect(relevantGroups(IDLE_CONTEXT)).toEqual([]);
    expect(groupOrder(IDLE_CONTEXT)[0]).toBe('camera');
  });
  it('landed: landing first; mining next when the gear is fitted', () => {
    expect(groupOrder(ctx({ landed: true, nearSurface: true }))[0]).toBe('land');
    expect(groupOrder(ctx({ landed: true, nearSurface: true, miningGear: true })).slice(0, 2)).toEqual(['land', 'mine']);
  });
  it('docked: docking and stations first, then fleet', () => {
    expect(groupOrder(ctx({ docked: true })).slice(0, 2)).toEqual(['dock', 'fleet']);
  });
  it('star map open: the map first', () => {
    expect(groupOrder(ctx({ mapOpen: true, docked: true }))[0]).toBe('map');
  });
  it('hand flying near a station: docking then hand flying', () => {
    expect(groupOrder(ctx({ handFlying: true, nearStation: true })).slice(0, 2)).toEqual(['dock', 'hand']);
  });
  it('every order holds every group once', () => {
    for (const c of [IDLE_CONTEXT, ctx({ landed: true, clamped: true, miningGear: true, docked: true, mapOpen: true, handFlying: true })]) {
      const o = groupOrder(c);
      expect(new Set(o).size).toBe(13);
      expect(o.length).toBe(13);
    }
  });
});

describe('touch buttons by context', () => {
  const ids = (c: ControlContext) => touchButtons(c).map((b) => b.id);
  const keys = (c: ControlContext) => touchButtons(c).map((b) => b.key);

  it('always: warp, pause, ship, focus, orbits, autopilot, map, contacts, save, controls', () => {
    for (const id of ['slower', 'pause', 'faster', 'ship', 'prev', 'next', 'orbits', 'plan', 'map', 'contacts', 'save', 'help']) expect(ids(IDLE_CONTEXT)).toContain(id);
    expect(ids(IDLE_CONTEXT)).not.toContain('dock');
    expect(ids(IDLE_CONTEXT)).not.toContain('pad');
  });
  it('near a station: dock; docking: stop; docked: services and undock, fleet', () => {
    expect(keys(ctx({ nearStation: true }))).toContain('g');
    expect(touchButtons(ctx({ docking: true, nearStation: true })).find((b) => b.id === 'dock')!.label).toBe('Stop dock');
    const d = ids(ctx({ docked: true }));
    expect(d).toEqual(expect.arrayContaining(['services', 'undock', 'fleet']));
    expect(d).not.toContain('dock');
    expect(d).not.toContain('hand');
  });
  it('near a surface: land at pad, land here, climb, legs; grapple adds clamp', () => {
    const k = keys(ctx({ nearSurface: true }));
    expect(k).toEqual(expect.arrayContaining(['1', '2', '3', 'y']));
    expect(k).not.toContain('5');
    expect(keys(ctx({ nearSurface: true, grapple: true }))).toContain('5');
  });
  it('landed: lift off, services, climb; dig with gear', () => {
    const k = keys(ctx({ landed: true, nearSurface: true }));
    expect(k).toEqual(expect.arrayContaining(['u', 'b', '3']));
    expect(k).not.toContain('1');
    expect(k).not.toContain('4');
    expect(keys(ctx({ landed: true, nearSurface: true, miningGear: true }))).toContain('4');
  });
  it('clamped to a rock: let go and deliver', () => {
    const b = touchButtons(ctx({ clamped: true, landed: true, nearSurface: true }));
    expect(b.find((x) => x.key === 'u')!.label).toBe('Let go');
    expect(b.map((x) => x.key)).toContain('8');
  });
  it('star map open: only the map buttons and time', () => {
    expect(keys(ctx({ mapOpen: true, docked: true }))).toEqual([',', ' ', '.', 'c', 'z', 'm', '?']);
  });
  it('hand flying: throttle buttons and the held flight pad', () => {
    expect(keys(ctx({ handFlying: true }))).toEqual(expect.arrayContaining(['r', 'z', 'x', '=', '-', 't']));
    const pad = touchFlightPad(ctx({ handFlying: true }));
    expect(pad.map((b) => b.key).sort()).toEqual(['a', 'd', 'e', 'h', 'i', 'j', 'k', 'l', 'n', 'q', 's', 'w']);
    expect(pad.every((b) => b.hold)).toBe(true);
    expect(touchFlightPad(IDLE_CONTEXT)).toEqual([]);
  });
  it('ids are unique and every key is one the table lists', () => {
    const table = tableKeys();
    for (const c of [IDLE_CONTEXT, ctx({ docked: true }), ctx({ landed: true, clamped: true, nearSurface: true, miningGear: true, handFlying: true }), ctx({ mapOpen: true })]) {
      const b = touchButtons(c);
      expect(new Set(b.map((x) => x.id)).size).toBe(b.length);
      for (const x of b) if (x.key) expect(table).toContain(x.key);
    }
  });
});

describe('touch detection', () => {
  const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
  const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
  it('iPhone and iPod and old iPads by user agent', () => {
    expect(detectTouch(IPHONE, 'iPhone', 5, '')).toBe(true);
    expect(detectTouch('Mozilla/5.0 (iPad; CPU OS 12_0 like Mac OS X)', 'iPad', 5, '')).toBe(true);
  });
  it('iPadOS: a Mac with a touch screen', () => {
    expect(detectTouch(MAC, 'MacIntel', 5, '')).toBe(true);
    expect(detectTouch(MAC, 'MacIntel', 0, '')).toBe(false);
  });
  it('desktops and Android stay off', () => {
    expect(detectTouch('Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'Win32', 0, '')).toBe(false);
    expect(detectTouch('Mozilla/5.0 (Linux; Android 14)', 'Linux armv8l', 5, '')).toBe(false);
  });
  it('?touch=1 and ?touch=0 force it', () => {
    expect(detectTouch(MAC, 'MacIntel', 0, '?touch=1')).toBe(true);
    expect(detectTouch(IPHONE, 'iPhone', 5, '?fx=off&touch=0')).toBe(false);
  });
});

describe('first-sessions hint', () => {
  it('shows for three sessions, then stops', () => {
    let stored: string | null = null;
    const shown: boolean[] = [];
    for (let i = 0; i < 5; i++) {
      const h = hintSession(stored);
      shown.push(h.show);
      stored = String(h.count);
    }
    expect(shown).toEqual([true, true, true, false, false]);
  });
  it('a junk value starts again', () => expect(hintSession('x')).toEqual({ count: 1, show: true }));
});

describe('under the ice (docs/oceans.md O4)', () => {
  it("at a phorcys's helm: her group first, her buttons and her pad", () => {
    const c = ctx({ phorcys: true, landed: true });
    expect(relevantGroups(c)[0]).toBe('phorcys');
    const ids = touchButtons(c).map((b) => b.id);
    for (const id of ['thr+', 'thr-', 'allstop', 'dock', 'trim', 'lamps', 'chase']) expect(ids).toContain(id);
    expect(ids).not.toContain('liftoff');
    const pad = touchFlightPad(c);
    expect(pad.every((b) => b.hold)).toBe(true);
    expect(pad.map((b) => b.key).sort()).toEqual(['a', 'd', 'e', 'i', 'j', 'k', 'l', 'q', 's', 'shift', 'w']);
  });
  it('below, not at a helm: launch and the market; no ship flying buttons', () => {
    const ids = touchButtons(ctx({ under: true, landed: true })).map((b) => b.id);
    expect(ids).toEqual(expect.arrayContaining(['launch', 'services']));
    expect(ids).not.toContain('liftoff');
    expect(touchFlightPad(ctx({ under: true }))).toEqual([]);
  });
});
