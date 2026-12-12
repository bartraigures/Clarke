// Graphics memory budget.
//
// iOS closes a page that holds too much graphics memory, and on a desktop a
// few 16k photographs can fill a card. Here every big GPU resource that can
// fall back to something cheaper registers: planet photographs (full size,
// and the small ones of far bodies, which fall back to the flat colour),
// cloud maps, normal maps, relief geometry, painted surfaces, the NPC pool's
// near-model caps. Each entry says how many bytes it holds, and how important
// it is now: its priority, the pixels its owner covers on screen now, or will
// cover a few seconds from now at the present closing speed (warp included:
// the speed is measured on the screen, in real seconds).
//
// The rules (see `MemBudget`):
// - an entry asks before loading (`admit`): it loads if it fits, or if room can
//   be made by evicting entries with less than half its priority that have
//   been resident at least `minResident` seconds;
// - once a second (`tick`) the budget is enforced: over budget, cold entries
//   (priority below half their load level) go first, lowest first; if that is
//   not enough, any evictable entry, lowest priority first (the safety valve:
//   a phone must never be closed by the system);
// - an entry evicted under pressure comes back only when it is worth twice
//   what it was when it went, or when there is room without evicting anyone
//   and `minResident` seconds have passed. Load at P, evict below P/2: nothing
//   thrashes.
//
// Eviction disposes the GPU copy and reloads from the file (render/release.ts:
// a released texture cannot be uploaded again from its CPU copy).
//
// No three.js here except `objectBytes` (duck-typed): the rules are tested
// without a renderer (membudget.test.ts).

export const MB = 1048576;

/** Budget defaults, MB of GPU memory. */
export const DESKTOP_MB = 1536;
export const SMALL_MB = 450;

export interface BudgetEnv {
  /** A phone or tablet. */
  small: boolean;
  /** navigator.deviceMemory, GB (browsers round it and cap it at 8), when the browser gives it. */
  deviceMemoryGB?: number;
  /** `?mem=` (MB), for testing. */
  overrideMB?: number;
}

/**
 * The budget in bytes. Desktop 1.5 GB, phones and tablets 450 MB; where the
 * browser tells the device's memory, no more than 30% of it (a 4 GB machine
 * gets about 1.2 GB, a 2 GB one about 600 MB); `?mem=` wins outright.
 */
export function budgetBytes(env: BudgetEnv): number {
  if (env.overrideMB !== undefined && env.overrideMB > 0) return env.overrideMB * MB;
  let mb = env.small ? SMALL_MB : DESKTOP_MB;
  if (env.deviceMemoryGB && env.deviceMemoryGB > 0) mb = Math.min(mb, Math.max(256, env.deviceMemoryGB * 1024 * 0.3));
  return Math.round(mb * MB);
}

/** `?mem=450` in a page's search string: MB, or undefined. */
export function memOverride(search: string): number | undefined {
  const m = /[?&]mem=(\d+(?:\.\d+)?)/.exec(search);
  return m ? Number(m[1]) : undefined;
}

/** GPU bytes of a texture w x h, 4 bytes a texel, with or without its mip chain (a third more). */
export const textureBytes = (w: number, h: number, mips = true, bpp = 4) => Math.round(w * h * bpp * (mips ? 4 / 3 : 1));

/**
 * Pixels a sphere of radius `r` at distance `d` covers in radius on screen
 * (`pxPerRadian`: screen height / (2 tan(fov/2))), now and `ahead` real
 * seconds from now at the rate its distance changed over the last `dt` real
 * seconds (from `prevD`). The larger of the two: an approaching world is
 * loaded before it is big.
 */
export function pixelsSoon(r: number, d: number, prevD: number | undefined, dt: number, pxPerRadian: number, ahead = 4): number {
  const now = (r / Math.max(1, d)) * pxPerRadian;
  if (prevD === undefined || !(dt > 0)) return now;
  const closing = (prevD - d) / dt; // m per real second, > 0 approaching
  if (!(closing > 0)) return now;
  const dSoon = Math.max(r * 1.02, d - closing * ahead);
  return Math.max(now, (r / Math.max(1, dSoon)) * pxPerRadian);
}

export interface MemEntry {
  /** Unique, e.g. 'map:earth', 'relief:moon'. */
  name: string;
  /** The body or object it belongs to. */
  owner: string;
  kind: 'map' | 'lo' | 'normal' | 'relief' | 'paint' | 'model' | 'pool';
  /** Bytes held on the GPU while resident. */
  bytes: number;
  /** Is it on the GPU now. */
  resident: boolean;
  /** Priority at which its owner wants it (P): pressure evicts it first once it is below P/2. */
  loadAt: number;
  /** Drop back to the fallback (smaller map, smooth sphere, flat colour). Absent: counted only. */
  evict?: () => void;
  /** Priority now (pixels covered, now or soon); worked out by the owner each `tick`. */
  priority?: () => number;
}

interface Slot {
  e: MemEntry;
  pri: number;
  /** When it last became resident, s. */
  since: number;
  /** Priority when last evicted under pressure (it comes back at twice that), and when. */
  evictedPri?: number;
  evictedAt?: number;
}

export interface MemReport {
  budgetMB: number;
  usedMB: number;
  /** What the entries alone hold, MB. */
  trackedMB: number;
  resident: { name: string; MB: number; priority: number }[];
  evicted: { name: string; MB: number; priority: number; at: number }[];
  evictions: number;
}

export class MemBudget {
  private slots = new Map<string, Slot>();
  /** Every pressure eviction so far. */
  evictions = 0;
  /** The last few, newest last (for space.memory). */
  readonly log: { name: string; bytes: number; priority: number; at: number }[] = [];

  constructor(
    public budget: number,
    private opts: {
      /** Clock, s (real time). */
      now: () => number;
      /** Seconds an entry stays before pressure may take it (the safety valve excepted). */
      minResident?: number;
      /** Measured GPU bytes in all (renderer.info.memory.total); else the entries' sum. */
      measured?: () => number;
    },
  ) {}

  private get minResident() { return this.opts.minResident ?? 8; }

  /** Add or replace an entry. */
  register(e: MemEntry): MemEntry {
    const old = this.slots.get(e.name);
    this.slots.set(e.name, { e, pri: old?.pri ?? 0, since: this.opts.now(), evictedPri: old?.evictedPri, evictedAt: old?.evictedAt });
    return e;
  }

  unregister(name: string): void { this.slots.delete(name); }

  entry(name: string): MemEntry | undefined { return this.slots.get(name)?.e; }

  /** Its owner says it is resident now (loaded), with this many bytes. */
  loaded(name: string, bytes?: number): void {
    const s = this.slots.get(name);
    if (!s) return;
    if (bytes !== undefined) s.e.bytes = bytes;
    if (!s.e.resident) s.since = this.opts.now();
    s.e.resident = true;
  }

  /** Its owner let it go by itself (looks small again): not a pressure eviction. */
  dropped(name: string): void {
    const s = this.slots.get(name);
    if (s) s.e.resident = false;
  }

  /** Bytes the entries hold. */
  tracked(): number {
    let n = 0;
    for (const s of this.slots.values()) if (s.e.resident) n += s.e.bytes;
    return n;
  }

  /** Bytes in use: measured if the renderer tells (it holds everything, not only entries), else the entries' sum. */
  used(): number {
    const m = this.opts.measured?.();
    return m !== undefined && m > 0 ? Math.max(m, this.tracked()) : this.tracked();
  }

  /** Priority last worked out (or given). */
  priorityOf(name: string): number { return this.slots.get(name)?.pri ?? 0; }

  /** Set an entry's priority now (owners that work it out every frame), without waiting for `tick`. */
  setPriority(name: string, p: number): void {
    const s = this.slots.get(name);
    if (s) s.pri = p;
  }

  private evictSlot(s: Slot): void {
    const now = this.opts.now();
    s.e.resident = false;
    s.evictedPri = s.pri;
    s.evictedAt = now;
    this.evictions++;
    this.log.push({ name: s.e.name, bytes: s.e.bytes, priority: s.pri, at: now });
    if (this.log.length > 20) this.log.shift();
    s.e.evict!();
  }

  /**
   * May entry `name` load now, holding `bytes` (default its own)? True when it
   * fits, or when room is made by evicting entries with less than half its
   * priority that have been in at least `minResident` s (they go now). An entry
   * that was evicted must be worth twice what it was then, unless it fits
   * with room to spare and has waited `minResident` s.
   */
  admit(name: string, bytes?: number): boolean {
    const s = this.slots.get(name);
    if (!s) return true;
    if (s.e.resident) return true;
    const need = bytes ?? s.e.bytes;
    const now = this.opts.now();
    const p = s.e.priority?.() ?? s.pri;
    s.pri = p;
    const free = this.budget - this.used();
    if (s.evictedPri !== undefined) {
      const waited = now - (s.evictedAt ?? -Infinity) >= this.minResident;
      const worth = p >= 2 * s.evictedPri;
      if (!(worth || (waited && need <= free))) return false;
    }
    if (need <= free) return this.ok(s, bytes);
    // Make room from entries worth less than half as much, old enough, lowest first (their priorities afresh).
    for (const v of this.slots.values()) if (v.e.resident && v.e.priority) v.pri = v.e.priority();
    const victims = [...this.slots.values()]
      .filter((v) => v !== s && v.e.resident && v.e.evict && v.pri < p / 2 && now - v.since >= this.minResident)
      .sort((a, b) => a.pri - b.pri);
    let room = free;
    const take: Slot[] = [];
    for (const v of victims) {
      if (room >= need) break;
      take.push(v);
      room += v.e.bytes;
    }
    if (room < need) return false;
    for (const v of take) this.evictSlot(v);
    return this.ok(s, bytes);
  }

  private ok(s: Slot, bytes?: number): boolean {
    if (bytes !== undefined) s.e.bytes = bytes;
    s.evictedPri = undefined;
    s.evictedAt = undefined;
    return true;
  }

  /**
   * Once a second: priorities afresh, then over budget evict. Cold entries
   * (below half their load level) first, lowest priority first, if they have
   * been in `minResident` s; then, still over, any evictable entry lowest
   * first whatever its age. Returns the names evicted.
   */
  tick(): string[] {
    for (const s of this.slots.values()) if (s.e.priority) s.pri = s.e.priority();
    const out: string[] = [];
    let over = this.used() - this.budget;
    if (over <= 0) return out;
    const now = this.opts.now();
    const res = [...this.slots.values()].filter((s) => s.e.resident && s.e.evict).sort((a, b) => a.pri - b.pri);
    const pass = (ok: (s: Slot) => boolean) => {
      for (const s of res) {
        if (over <= 0) return;
        if (!s.e.resident || !ok(s)) continue;
        over -= s.e.bytes;
        out.push(s.e.name);
        this.evictSlot(s);
      }
    };
    pass((s) => s.pri < s.e.loadAt / 2 && now - s.since >= this.minResident);
    pass(() => true);
    return out;
  }

  report(): MemReport {
    const mb = (n: number) => Math.round((n / MB) * 10) / 10;
    const all = [...this.slots.values()];
    return {
      budgetMB: mb(this.budget),
      usedMB: mb(this.used()),
      trackedMB: mb(this.tracked()),
      resident: all.filter((s) => s.e.resident).sort((a, b) => b.e.bytes - a.e.bytes)
        .map((s) => ({ name: s.e.name, MB: mb(s.e.bytes), priority: Math.round(s.pri) })),
      evicted: all.filter((s) => !s.e.resident && s.evictedPri !== undefined)
        .map((s) => ({ name: s.e.name, MB: mb(s.e.bytes), priority: Math.round(s.pri), at: Math.round(s.evictedAt ?? 0) })),
      evictions: this.evictions,
    };
  }
}

type Typedish = { byteLength?: number; length?: number; BYTES_PER_ELEMENT?: number };
interface AttrLike { count: number; itemSize: number; array?: Typedish }
interface GeoLike { attributes: Record<string, AttrLike>; index?: AttrLike | null }
interface TexLike { image?: { width?: number; height?: number; depth?: number } | null; generateMipmaps?: boolean; mipmaps?: unknown[] }

/**
 * GPU bytes of a model (anything with traverse): geometry by count x item
 * size (kept when render/release.ts has emptied the arrays), textures by
 * their size, each counted once.
 */
export function objectBytes(root: { traverse(f: (o: unknown) => void): void }): number {
  const seen = new Set<unknown>();
  let n = 0;
  const attr = (a: AttrLike | null | undefined) => {
    if (!a || seen.has(a)) return;
    seen.add(a);
    n += a.count * a.itemSize * (a.array?.BYTES_PER_ELEMENT ?? 4);
  };
  const tex = (t: TexLike | null | undefined) => {
    if (!t || seen.has(t) || !t.image) return;
    seen.add(t);
    const { width = 0, height = 0, depth = 1 } = t.image;
    n += textureBytes(width, height * (depth || 1), t.generateMipmaps !== false);
  };
  root.traverse((o) => {
    const m = o as { geometry?: GeoLike; material?: unknown };
    if (m.geometry && !seen.has(m.geometry)) {
      seen.add(m.geometry);
      for (const a of Object.values(m.geometry.attributes ?? {})) attr(a);
      attr(m.geometry.index);
    }
    const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
    for (const mat of mats) {
      if (seen.has(mat)) continue;
      seen.add(mat);
      for (const v of Object.values(mat as Record<string, unknown>)) {
        if (v && typeof v === 'object' && (v as { isTexture?: boolean }).isTexture) tex(v as TexLike);
      }
    }
  });
  return n;
}

/** GPU bytes of one geometry (count x item size, so right after render/release.ts has emptied it too). */
export function geometryBytes(g: GeoLike): number {
  return objectBytes({ traverse: (f) => f({ geometry: g }) });
}

/** Bytes of a sphere grid w x h segments: position, normal, uv (32 bytes a vertex) and a 32-bit index. */
export const sphereBytes = (w: number, h: number) => (w + 1) * (h + 1) * 32 + w * h * 6 * 4;

/** The NPC near field's caps (sim/nearfield.ts nearCaps): full, and under pressure. */
export interface PoolCaps { moving: number; still: number }
/**
 * The near field's model caps for the memory in use: full below 80% of the
 * budget, halved above 92% (and kept halved until use falls back under 80%:
 * hysteresis), a quarter (at least 2 and 6) above 100%.
 */
export function poolCaps(usedFrac: number, cur: PoolCaps, full: PoolCaps): PoolCaps {
  const half = { moving: Math.max(3, Math.round(full.moving / 2)), still: Math.max(8, Math.round(full.still / 2)) };
  const quarter = { moving: Math.max(2, Math.round(full.moving / 4)), still: Math.max(6, Math.round(full.still / 4)) };
  if (usedFrac > 1) return quarter;
  if (usedFrac > 0.92) return cur.moving < half.moving ? cur : half;
  if (usedFrac < 0.8) return full;
  return cur;
}
