import { describe, expect, it } from 'vitest';
import { vec3 } from './sim/kepler';
import { Ship } from './sim/ship';
import { SOL } from './sim/sol';
import { System } from './sim/system';
import { fleetOfOne } from './sim/fleet';
import { encode, memoryStore, placesOf, SaveError, SAVE_VERSION, SaveStore, SectionRegistry, takeSnapshot, type Snapshot } from './save';
import {
  defaultName, describeSnapshot, exportText, fileBytesToText, fileName, FILE_EXT, importText, kvBackend, NamedSaves, gameDate,
} from './savefile';

const T0 = 8e8;

function snap(extra: Partial<Snapshot> = {}, docked = true): Snapshot {
  const sys = new System(SOL);
  sys.update(T0);
  const st = sys.get('highdock');
  const ship = new Ship(sys.get('earth'), { ...st.def.elements! }, T0);
  if (docked) ship.dock(st, vec3(30, -5, 2));
  const reg = new SectionRegistry();
  reg.register('trade', { save: () => ({ credits: 1234 }), load: () => {} });
  return takeSnapshot({
    t: T0, clockLag: 0, systems: [], ship: ship.snapshot(),
    carriers: placesOf(sys.bodies.filter((b) => b.def.design === 'truss' || b.def.design === 'needle')),
    berths: [], cross: null, auto: null, docking: null, visitors: [], moved: [], fleet: fleetOfOne(),
    view: { focus: null, dist: 190, yaw: 0.3, pitch: 0.1, orbits: true },
    ...extra,
  }, reg, 1_700_000_000_000);
}
const names = (id: string) => (({ highdock: 'High Dock', earth: 'Earth' }) as Record<string, string>)[id] ?? id;

describe('describing a save', () => {
  it('names a save by date, ship and place', () => {
    const s = snap();
    expect(describeSnapshot(s, names)).toEqual({ ship: s.fleet.ships[0].name, place: 'at High Dock' });
    expect(defaultName(s, names)).toBe(`${gameDate(T0)} ${s.fleet.ships[0].name} at High Dock`);
    expect(describeSnapshot(snap({}, false), names).place).toBe('near Earth');
  });

  it('makes safe file names', () => {
    expect(fileName('2037-06-15 Packet at Fairlead Strand')).toBe('2037-06-15-Packet-at-Fairlead-Strand' + FILE_EXT);
    expect(fileName('../../etc/passwd')).toBe('etc-passwd' + FILE_EXT);
    expect(fileName('Ünïcode: <bad>?*|"')).toBe('Unicode-bad' + FILE_EXT);
    expect(fileName('   ')).toBe('clarke-save' + FILE_EXT);
    expect(fileName('x'.repeat(300)).length).toBe(80 + FILE_EXT.length);
  });
});

describe('named saves', () => {
  it('round trip: add, list, read, rename, overwrite, delete', async () => {
    const kv = memoryStore(), store = new NamedSaves(kvBackend(kv));
    const s = snap();
    const m = await store.add('Before the Moon', s, names);
    if (typeof m === 'string') throw new Error(m);
    expect(m.name).toBe('Before the Moon');
    expect(m.place).toBe('at High Dock');
    expect(m.size).toBe(encode(s).length);
    expect(await store.read(m.id)).toEqual(s);
    // A second save, newer, lists first; an empty name gets the default.
    const m2 = await store.add('  ', { ...s, savedAt: s.savedAt + 1000 }, names);
    if (typeof m2 === 'string') throw new Error(m2);
    expect(m2.name).toBe(defaultName(s, names));
    expect((await store.list()).map((x) => x.id)).toEqual([m2.id, m.id]);
    expect(await store.rename(m.id, 'Renamed')).toBeNull();
    expect(await store.rename(m.id, ' ')).toMatch(/name/);
    expect((await store.list()).find((x) => x.id === m.id)!.name).toBe('Renamed');
    const later = { ...s, t: T0 + 86400 * 3, savedAt: s.savedAt + 5000 };
    expect(await store.overwrite(m.id, later, names)).toBeNull();
    expect((await store.read(m.id)).t).toBe(T0 + 86400 * 3);
    const after = (await store.list()).find((x) => x.id === m.id)!;
    expect(after.name).toBe('Renamed');
    expect(after.t).toBe(T0 + 86400 * 3);
    expect(await store.remove(m.id)).toBeNull();
    expect((await store.list()).map((x) => x.id)).toEqual([m2.id]);
    await expect(store.read(m.id)).rejects.toThrow(SaveError);
  });

  it('a full store says so, changes nothing, and never touches the autosave', async () => {
    const kv = memoryStore();
    const auto = new SaveStore(kv);
    const s = snap();
    expect(auto.write('auto', s)).toBeNull();
    const store = new NamedSaves(kvBackend(kv));
    const kept = await store.add('kept', s, names);
    if (typeof kept === 'string') throw new Error(kept);
    // Now the storage is full for anything new.
    const full = { ...kv, setItem: (k: string, v: string) => { if (!kv.data.has(k) || k.endsWith('index')) throw Object.assign(new Error('full'), { name: 'QuotaExceededError' }); kv.setItem(k, v); } };
    const fullStore = new NamedSaves(kvBackend(full));
    const r = await fullStore.add('one more', s, names);
    expect(r).toMatch(/storage is full/);
    expect((await fullStore.list()).map((x) => x.name)).toEqual(['kept']);
    expect([...kv.data.keys()].filter((k) => k.startsWith('space.named.n')).length).toBe(1);
    // The index cannot be written either: overwrite fails and leaves the old save as it was.
    expect(await fullStore.overwrite(kept.id, { ...s, t: T0 + 99 }, names)).toMatch(/storage is full/);
    expect((await store.read(kept.id)).t).toBe(T0);
    expect(auto.read('auto')).toEqual(s);
  });
});

describe('save files', () => {
  it('export, import: the same snapshot, and the name comes back', () => {
    const s = snap();
    const text = exportText(s, 'My save', names);
    const back = importText(text);
    expect(back.save).toEqual(s);
    expect(back.name).toBe('My save');
    expect(JSON.parse(text).place).toBe('at High Dock');
  });

  it('a bare save (a storage slot as text) imports too', () => {
    const s = snap();
    expect(importText(encode(s))).toEqual({ save: s, name: null });
  });

  it('refuses bad files clearly', () => {
    expect(() => importText('not json {')).toThrow(/not a saved game/);
    expect(() => importText('[1,2]')).toThrow(/no version/);
    expect(() => importText('{"format":"something-else","save":{}}')).toThrow(/not a saved game of this game/);
    expect(() => importText('{"format":"clarke-save","save":null}')).toThrow(/no version/);
    expect(() => importText(JSON.stringify({ format: 'clarke-save', save: { version: SAVE_VERSION + 1 } }))).toThrow(/newer version/);
    // Right shape at the top, broken inside.
    const s = JSON.parse(encode(snap())) as any;
    s.ship = 'nonsense';
    expect(() => importText(JSON.stringify({ format: 'clarke-save', name: 'x', save: s }))).toThrow(/damaged or unreadable/);
    try {
      importText('{"version":1');
    } catch (e) {
      expect(e).toBeInstanceOf(SaveError);
    }
  });

  it('an old save (version 4, before the fleet) still imports, brought up to date', () => {
    const old = JSON.parse(encode(snap())) as any;
    old.version = 4;
    delete old.fleet;
    delete old.rovers;
    const back = importText(JSON.stringify({ format: 'clarke-save', name: 'old', save: old }));
    expect(back.save.version).toBe(SAVE_VERSION);
    expect(back.save.fleet.ships.length).toBe(1);
    expect(back.save.rovers.rovers).toEqual([]);
  });

  it('opens a gzip file as well as plain text', async () => {
    const text = exportText(snap(), 'zipped', names);
    const gz = new Uint8Array(await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
    expect(gz[0]).toBe(0x1f);
    expect(importText(await fileBytesToText(gz)).name).toBe('zipped');
    expect(await fileBytesToText(new TextEncoder().encode(text))).toBe(text);
    await expect(fileBytesToText(new Uint8Array([0x1f, 0x8b, 1, 2, 3]))).rejects.toThrow(/damaged/);
  });
});
