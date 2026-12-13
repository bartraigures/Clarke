// Named saves, and saves as files. Plain logic with no page in sight (tests run
// it in Node): a store of named save slots on top of a small async back end
// (IndexedDB in the browser, a key-value store such as localStorage as a
// fall-back and in tests), describing a save in words, and turning a save into
// a file to download and a file back into a save.
//
// The autosave and quick-save stay where they always were (localStorage,
// src/save.ts SaveStore). Named saves go to IndexedDB, which has far more room
// than localStorage's few megabytes, so however many named saves there are they
// can never crowd out the autosave.
import { J2000_UNIX } from './sim/sol';
import { decode, encode, SaveError, type KeyValue, type Snapshot } from './save';

/** What the list shows of a named save, kept apart from its text so listing is cheap. */
export interface NamedMeta {
  id: string;
  name: string;
  /** Real time it was saved, ms since 1970. */
  savedAt: number;
  /** Game time, s since J2000. */
  t: number;
  /** The flown ship's name. */
  ship: string;
  /** Where she was, in words. */
  place: string;
  /** Size of the save's text, characters (about bytes). */
  size: number;
}

/** Where named saves are kept: metadata and text under one id. Every call may fail (quota, storage refused). */
export interface NamedBackend {
  list(): Promise<NamedMeta[]>;
  text(id: string): Promise<string | null>;
  put(meta: NamedMeta, text: string): Promise<void>;
  meta(meta: NamedMeta): Promise<void>;
  remove(id: string): Promise<void>;
  /** For the panel: 'browser database' or 'local storage' or 'this page only'. */
  readonly kind: string;
}

// ------------------------------------------------------------ describing a save

/** The game date of a save, YYYY-MM-DD. */
export const gameDate = (t: number) => new Date((t + J2000_UNIX) * 1000).toISOString().slice(0, 10);

/**
 * A save's ship and place, in words, from the snapshot alone. `nameOf` turns a
 * body id into a name (main.ts: the body's name, or the id if not in the world).
 */
export function describeSnapshot(s: Snapshot, nameOf: (id: string) => string = (id) => id): { ship: string; place: string } {
  const f = s.fleet;
  const flown = f && Array.isArray(f.ships) ? f.ships[f.active] : undefined;
  const ship = flown?.name || 'Packet';
  const sh = s.ship as Snapshot['ship'] & { crashed?: boolean };
  let place: string;
  if (s.cross) place = 'between the stars';
  else if (sh.docked) place = `at ${nameOf(sh.docked.station)}`;
  else if (sh.landed) place = `on ${nameOf(sh.parent)}`;
  else place = `near ${nameOf(sh.parent)}`;
  return { ship, place };
}

/** The name offered for a new save: "2037-06-15 Packet at Fairlead Strand". */
export function defaultName(s: Snapshot, nameOf?: (id: string) => string): string {
  const d = describeSnapshot(s, nameOf);
  return `${gameDate(s.t)} ${d.ship} ${d.place}`;
}

/** A save's size for the list: "84 kB". */
export function fmtSize(chars: number): string {
  if (chars < 1024) return `${chars} B`;
  if (chars < 1024 * 1024) return `${Math.round(chars / 1024)} kB`;
  return `${(chars / 1024 / 1024).toFixed(1)} MB`;
}

// ------------------------------------------------------------ files

/** What a downloaded save file holds: a little about it, then the save exactly as stored. */
export interface SaveFile {
  format: 'clarke-save';
  name: string;
  ship: string;
  place: string;
  save: Snapshot;
}

export const FILE_EXT = '.clarke.json';

/** A file name from a save's name: letters, digits, spaces made dashes; nothing a file system could object to. */
export function fileName(name: string): string {
  const base = name
    .normalize('NFKD').replace(/[̀-ͯ]/g, '') // accents off
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 80);
  return (base || 'clarke-save') + FILE_EXT;
}

/** A save as the text of a file. */
export function exportText(s: Snapshot, name: string, nameOf?: (id: string) => string): string {
  const d = describeSnapshot(s, nameOf);
  const f: SaveFile = { format: 'clarke-save', name, ship: d.ship, place: d.place, save: s };
  return JSON.stringify(f, null, 1);
}

/**
 * The text of a file back to a save, checked and brought up to date by
 * save.ts's own migrations. Takes a downloaded file, or a bare save (the text
 * of a localStorage slot). Throws SaveError with a reason fit to show.
 */
export function importText(text: string): { save: Snapshot; name: string | null } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SaveError('the file is not a saved game (not JSON)');
  }
  if (!raw || typeof raw !== 'object') throw new SaveError('the file is not a saved game');
  const o = raw as Record<string, unknown>;
  let inner: unknown = raw, name: string | null = null;
  if (o.format !== undefined) {
    if (o.format !== 'clarke-save') throw new SaveError('the file is not a saved game of this game');
    inner = o.save;
    name = typeof o.name === 'string' ? o.name : null;
  }
  if (!inner || typeof inner !== 'object' || typeof (inner as { version?: unknown }).version !== 'number') throw new SaveError('the file is not a saved game (no version)');
  try {
    return { save: decode(JSON.stringify(inner)), name };
  } catch (e) {
    if (e instanceof SaveError) throw new SaveError(`the save in the file is damaged or unreadable: ${e.message}`);
    throw new SaveError(`the save in the file is damaged or unreadable: ${(e as Error).message}`);
  }
}

/** Bytes of a picked file to text: gzip (a .gz someone made) is opened first. */
export async function fileBytesToText(bytes: Uint8Array): Promise<string> {
  if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
    if (typeof DecompressionStream === 'undefined') throw new SaveError('this browser cannot open a compressed save');
    try {
      const out = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
      return await new Response(out).text();
    } catch {
      throw new SaveError('the compressed file is damaged');
    }
  }
  return new TextDecoder().decode(bytes);
}

// ------------------------------------------------------------ named saves

/** Whether an error is the storage being full. */
export function isQuota(e: unknown): boolean {
  const n = (e as { name?: string })?.name ?? '';
  return n === 'QuotaExceededError' || n === 'NS_ERROR_DOM_QUOTA_REACHED' || (e as { code?: number })?.code === 22;
}

/** A message fit to show for a failed write. */
export function writeError(e: unknown): string {
  if (isQuota(e)) return 'storage is full: delete or download and delete some named saves (the autosave is kept apart and is safe)';
  return `storage refused (${(e as Error)?.name || (e as Error)?.message || 'unknown'})`;
}

let idSeq = 0;
const newId = (now: number) => `n${now.toString(36)}${(idSeq++).toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;

/** Named save slots. Every method is async; writes return an error message, or null. */
export class NamedSaves {
  constructor(readonly backend: NamedBackend) {}

  /** Newest first. Empty if the store cannot be read. */
  async list(): Promise<NamedMeta[]> {
    try {
      return (await this.backend.list()).sort((a, b) => b.savedAt - a.savedAt);
    } catch {
      return [];
    }
  }

  /** Save to a new slot. Returns the new slot's metadata, or an error message. */
  async add(name: string, s: Snapshot, nameOf?: (id: string) => string): Promise<NamedMeta | string> {
    const text = encode(s);
    const d = describeSnapshot(s, nameOf);
    const meta: NamedMeta = { id: newId(s.savedAt), name: name.trim() || defaultName(s, nameOf), savedAt: s.savedAt, t: s.t, ship: d.ship, place: d.place, size: text.length };
    try {
      await this.backend.put(meta, text);
      return meta;
    } catch (e) {
      try { await this.backend.remove(meta.id); } catch { /* nothing more */ }
      return writeError(e);
    }
  }

  /** Save over a slot, keeping its name. The old save stays if the write fails. */
  async overwrite(id: string, s: Snapshot, nameOf?: (id: string) => string): Promise<string | null> {
    const old = (await this.list()).find((m) => m.id === id);
    if (!old) return 'that save is gone';
    const text = encode(s);
    const d = describeSnapshot(s, nameOf);
    try {
      await this.backend.put({ ...old, savedAt: s.savedAt, t: s.t, ship: d.ship, place: d.place, size: text.length }, text);
      return null;
    } catch (e) {
      return writeError(e);
    }
  }

  async rename(id: string, name: string): Promise<string | null> {
    const old = (await this.list()).find((m) => m.id === id);
    if (!old) return 'that save is gone';
    if (!name.trim()) return 'a save needs a name';
    try {
      await this.backend.meta({ ...old, name: name.trim() });
      return null;
    } catch (e) {
      return writeError(e);
    }
  }

  async remove(id: string): Promise<string | null> {
    try {
      await this.backend.remove(id);
      return null;
    } catch (e) {
      return writeError(e);
    }
  }

  /** The save's text (null if gone or unreadable). */
  async text(id: string): Promise<string | null> {
    try {
      return await this.backend.text(id);
    } catch {
      return null;
    }
  }

  /** Read and check a slot. Throws SaveError for one that is there but bad, or gone. */
  async read(id: string): Promise<Snapshot> {
    const text = await this.text(id);
    if (text === null) throw new SaveError('that save is gone');
    return decode(text);
  }
}

// ------------------------------------------------------------ back ends

/** Named saves in a key-value store (localStorage when there is no IndexedDB; tests). */
export function kvBackend(kv: KeyValue, prefix = 'space.named.', kind = 'local storage'): NamedBackend {
  const indexKey = prefix + 'index';
  const index = (): NamedMeta[] => {
    const t = kv.getItem(indexKey);
    if (!t) return [];
    try {
      const a = JSON.parse(t);
      return Array.isArray(a) ? a : [];
    } catch {
      return [];
    }
  };
  const setIndex = (list: NamedMeta[]) => kv.setItem(indexKey, JSON.stringify(list));
  return {
    kind,
    list: async () => index(),
    text: async (id) => kv.getItem(prefix + id),
    put: async (meta, text) => {
      const key = prefix + meta.id, old = kv.getItem(key);
      kv.setItem(key, text); // throws when full: nothing changed
      try {
        setIndex([...index().filter((m) => m.id !== meta.id), meta]);
      } catch (e) {
        if (old === null) kv.removeItem(key); else kv.setItem(key, old);
        throw e;
      }
    },
    meta: async (meta) => setIndex(index().map((m) => (m.id === meta.id ? meta : m))),
    remove: async (id) => {
      kv.removeItem(prefix + id);
      setIndex(index().filter((m) => m.id !== id));
    },
  };
}

const req = <T>(r: IDBRequest<T>) => new Promise<T>((ok, no) => {
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(r.error);
});
const done = (tx: IDBTransaction) => new Promise<void>((ok, no) => {
  tx.oncomplete = () => ok();
  tx.onerror = () => no(tx.error);
  tx.onabort = () => no(tx.error ?? new DOMException('aborted', 'AbortError'));
});

/** Named saves in IndexedDB: database 'space-saves', stores 'meta' and 'text' (by id). Null if IndexedDB is not offered. */
export function idbBackend(name = 'space-saves'): NamedBackend | null {
  if (typeof indexedDB === 'undefined') return null;
  let db: Promise<IDBDatabase> | null = null;
  const open = () => (db ??= new Promise<IDBDatabase>((ok, no) => {
    const r = indexedDB.open(name, 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('meta', { keyPath: 'id' });
      r.result.createObjectStore('text');
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => { db = null; no(r.error); };
    r.onblocked = () => { db = null; no(new DOMException('blocked', 'InvalidStateError')); };
  }));
  const tx = async (mode: IDBTransactionMode) => (await open()).transaction(['meta', 'text'], mode);
  return {
    kind: 'browser database',
    list: async () => req((await tx('readonly')).objectStore('meta').getAll() as IDBRequest<NamedMeta[]>),
    text: async (id) => ((await req((await tx('readonly')).objectStore('text').get(id))) as string | undefined) ?? null,
    put: async (meta, text) => {
      const t = await tx('readwrite');
      t.objectStore('text').put(text, meta.id);
      t.objectStore('meta').put(meta);
      await done(t); // one transaction: both or neither
    },
    meta: async (meta) => {
      const t = await tx('readwrite');
      t.objectStore('meta').put(meta);
      await done(t);
    },
    remove: async (id) => {
      const t = await tx('readwrite');
      t.objectStore('text').delete(id);
      t.objectStore('meta').delete(id);
      await done(t);
    },
  };
}
