// Tiled planet photographs at run time (render/tilemath.ts has the sums,
// tools/tiles/build.mjs cuts the tiles).
//
// A tiled globe's material samples its own picture as before (map or alphaMap:
// the 4096 base main.ts loads, or the small map; three.js samples it exactly as
// on an untiled globe), and over it (`over`) the
// full-resolution tiles in an atlas, where they are on screen at a texel
// density that needs them. Per fragment: the texel footprint from the
// derivatives of the texture coordinates; for each stored level, the tile
// under the point (indirection table: slot, resident, fade), its texel in the
// atlas (no mips: each level is used only while it is at most about 2.4 times
// minified, then fades to the next coarser one, and last to the base, whose
// mips take over), mixed in by resident x fade x density weight.
//
// Tiles are fetched nearest-need first (selectTiles, for where the eye is and
// where it will be 2 s on at its present speed), a few at a time, copied into
// their slot on the GPU (renderer.copyTextureToTexture) and faded in over
// FADE_S. With the eye far away none are wanted, none load, and after IDLE_S
// the atlas goes. Its memory is under the budget (render/membudget.ts):
// `mayCreate` asks before the first fetch, `sized` gives the atlas's true size.
//
// Tiles come as JPEG, or as KTX2 (Basis UASTC, transcoded by three's
// KTX2Loader to BC7, ASTC or ETC on the player's machine: a quarter of the
// memory) when the globe's info.json says it has them and a loader is given.
// The atlas then takes the first tile's compressed format; tiles are copied
// block for block (1032 is a multiple of 4). KTX2 tiles were flipped
// north-south when built, so on the GPU they lie as an uploaded JPEG does and
// the sums are the same.
import * as THREE from 'three/webgpu';
import { clamp, dFdx, dFdy, float, floor, int, ivec2, length, log2, max, mix, round, texture, textureLoad, uv, vec2 } from 'three/tsl';
import { releaseTextureAfterUpload } from './release';
import { textureBytes } from './membudget';
import { atlasUV, indirectionLayout, selectTiles, tileFile, tileId, type TileInfo, type TileKey, type Wanted } from './tilemath';

export const FADE_S = 0.4;
export const IDLE_S = 10;
export const SELECT_S = 0.25;
/** Fetches at once per globe. */
export const IN_FLIGHT = 3;

type V4 = THREE.Node<'vec4'>;

/** What TiledMap needs of the renderer. */
export interface TileRenderer {
  copyTextureToTexture(a: THREE.Texture, b: THREE.Texture, r: null, p: THREE.Vector2): void;
  initTexture?(t: THREE.Texture): void;
  backend?: { isWebGLBackend?: boolean; copyTextureToTexture?(a: THREE.Texture, b: THREE.Texture, r: null, p: THREE.Vector2): void };
}
/** Something that loads a texture from a URL (THREE.TextureLoader, KTX2Loader). */
export interface TexLoader { load(url: string, ok: (t: THREE.Texture) => void, progress?: undefined, fail?: (e: unknown) => void): unknown }

/** Atlas side in pixels for `slots` slots a side. */
export const atlasSize = (info: TileInfo, slots: number) => (info.tile + 2 * info.pad) * slots;

/** Slots a side for a memory budget: 4 (16 tiles, 68 MB) on a desktop, 3 (9 tiles, 38 MB) under 600 MB. */
export const slotsFor = (budgetBytes: number) => (budgetBytes < 600 * 1048576 ? 3 : 4);

/**
 * The atlas's stand-in until the first tile: filtered like the atlas (linear,
 * no mips), so the shader is built once the way the atlas is sampled. (A
 * DataTexture is nearest-filtered by default, and three then builds a point
 * fetch with no sampler: tiles were point-sampled, not bilinear.)
 */
function blank(): THREE.DataTexture {
  const t = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

/** One stored level's part of the shader: the tile's texel and its weight (resident x fade x density). */
interface Layer { node: V4; w: THREE.Node<'float'> }

interface Slot { key: TileKey | null; ready: boolean; fade: number }

export class TiledMap {
  readonly S: number;
  readonly A: number;
  private layers: Layer[] = [];
  private atlasNodes: THREE.TextureNode[] = [];
  private placeholder: THREE.DataTexture;
  atlas: THREE.Texture | null = null;
  private ind: THREE.DataTexture;
  private indData: Uint8Array;
  private layout: ReturnType<typeof indirectionLayout>;
  private slots: Slot[];
  private where = new Map<string, number>();
  private loading = 0;
  private lastSelect = -Infinity;
  private lastWanted = -Infinity;
  private prevCam: [number, number, number] | null = null;
  private prevT = 0;
  private loader: TexLoader;
  /** Tiles as KTX2 (compressed), else JPEG. */
  readonly ktx: boolean;
  /** The last selection, for space.tiles. */
  wanted: Wanted[] = [];
  loads = 0;
  /** A copy into the atlas threw: no more fetches (the base alone shows). */
  broken = false;

  constructor(
    readonly info: TileInfo,
    /** Folder URL of the tiles, ending in '/'. */
    readonly url: string,
    /** The colour space of the picture under the tiles (the material's map or alphaMap): tiles are decoded the same way. */
    private pictureSpace: () => string,
    readonly perSide: number,
    private renderer: TileRenderer,
    private hooks: { mayCreate: (bytes: number) => boolean; dropped: () => void; sized?: (bytes: number) => void } = { mayCreate: () => true, dropped: () => {} },
    /** A KTX2Loader (support detected) to take the KTX2 tiles with, if the globe has them. */
    ktx2: TexLoader | null = null,
  ) {
    this.ktx = !!(ktx2 && (info as TileInfo & { ktx?: boolean }).ktx);
    this.loader = this.ktx ? ktx2! : new THREE.TextureLoader();
    this.S = info.tile + 2 * info.pad;
    this.A = atlasSize(info, perSide);
    this.slots = Array.from({ length: perSide * perSide }, () => ({ key: null, ready: false, fade: 0 }));
    this.layout = indirectionLayout(info);
    this.indData = new Uint8Array(this.layout.width * this.layout.height * 4);
    this.ind = new THREE.DataTexture(this.indData, this.layout.width, this.layout.height);
    this.ind.magFilter = this.ind.minFilter = THREE.NearestFilter;
    this.ind.generateMipmaps = false;
    this.ind.needsUpdate = true;
    this.placeholder = blank();
    this.build();
  }

  /** Tiles' colour space: the picture's under them, so a tile gives what the picture gives at the same point. */
  tileColorSpace(): string {
    return this.pictureSpace() === THREE.SRGBColorSpace ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  }

  /**
   * The shader: `base` (the material's own colour or opacity, from its map) with each
   * level's tile mixed over it, coarse to fine; `tile` turns a tile's texel into the same
   * quantity (e.g. times the material's colour, or opacity times green).
   */
  over<T extends THREE.Node>(base: T, tile: (texel: V4) => T): T {
    return this.mixOver(this.layers, base, tile);
  }

  /**
   * As `over`, at other texture coordinates `st` (the globe's own uv on another mesh: the close-up terrain
   * patch, render/grounddetail.ts), with its own nodes on the same atlas and table: the patch then shows
   * the very tiles the globe round it shows.
   */
  overAt<T extends THREE.Node>(base: T, tile: (texel: V4) => T, st: THREE.Node<'vec2'>): T {
    return this.mixOver(this.layersAt(st), base, tile);
  }

  private mixOver<T extends THREE.Node>(layers: Layer[], base: T, tile: (texel: V4) => T): T {
    let v = base as unknown as THREE.Node;
    for (const L of layers) v = mix(v as never, tile(L.node) as never, L.w) as unknown as THREE.Node;
    return v as unknown as T;
  }

  /** Each level's tile texel and weight. */
  private build(): void {
    this.layers = this.layersAt(uv());
  }

  private layersAt(st: THREE.Node<'vec2'>): Layer[] {
    const info = this.info, T = info.tile, S = this.S, A = this.A, N = info.levels.length;
    const layers: Layer[] = [];
    const full = info.levels[N - 1];
    const g = st.mul(vec2(full.w, full.h));
    const lodFull = log2(max(max(length(dFdx(g)), length(dFdy(g))), float(1e-6)));
    info.levels.forEach((lv, i) => {
      const X = st.x.mul(lv.w), Y = float(1).sub(st.y).mul(lv.h);
      const tx = clamp(floor(X.div(T)), 0, lv.nx - 1), ty = clamp(floor(Y.div(T)), 0, lv.ny - 1);
      const e = textureLoad(this.ind, ivec2(int(tx), int(ty.add(this.layout.offsets[i])))) as unknown as V4;
      const sx = round(e.r.mul(255)), sy = round(e.g.mul(255));
      const lx = X.sub(tx.mul(T)).add(info.pad), ly = Y.sub(ty.mul(T)).add(info.pad);
      const at = vec2(sx.mul(S).add(lx), sy.mul(S).add(S).sub(ly)).div(A);
      const node = texture(this.atlas ?? this.placeholder, at).level(int(0)) as unknown as THREE.TextureNode;
      this.atlasNodes.push(node);
      const lod = lodFull.sub(N - 1 - i);
      const w = e.b.mul(e.a).mul(clamp(float(1.25).sub(lod), 0, 1));
      layers.push({ node: node as unknown as V4, w: w as unknown as THREE.Node<'float'> });
    });
    return layers;
  }

  /** Has the budget said yes to an atlas (it is made with the first tile, in that tile's format). */
  private granted = false;
  /** GPU bytes held (the atlas; the indirection table is a few hundred bytes). */
  get bytes(): number { return this.atlas ? atlasBytes(this.atlas) : 0; }
  /** What an atlas will hold, asked of the budget before the first tile: a byte a texel compressed (BC7, ASTC), else four. */
  get expectedBytes(): number { return textureBytes(this.A, this.A, false, this.ktx ? 1 : 4); }
  get resident(): number { return this.slots.filter((s) => s.ready).length; }

  private setEntry(k: TileKey, slot: number, on: boolean, fade = 0) {
    const i = 4 * ((this.layout.offsets[k.l] + k.y) * this.layout.width + k.x);
    const sx = slot % this.perSide, sy = Math.floor(slot / this.perSide);
    this.indData[i] = on ? sx : 0;
    this.indData[i + 1] = on ? sy : 0;
    this.indData[i + 2] = on ? 255 : 0;
    this.indData[i + 3] = on ? Math.round(fade * 255) : 0;
    this.ind.needsUpdate = true;
  }

  /** Ask the budget for room for an atlas (once, until it is dropped). */
  private grant(): boolean {
    if (this.granted) return true;
    if (!this.hooks.mayCreate(this.expectedBytes)) return false;
    return (this.granted = true);
  }

  /** The atlas, made for the first tile: its format (compressed or not) and colour space. */
  private makeAtlas(tile: THREE.Texture): THREE.Texture {
    if (this.atlas) return this.atlas;
    let a: THREE.Texture;
    const c = tile as THREE.CompressedTexture;
    if (c.isCompressedTexture) {
      // Bytes a 4 x 4 block from the tile itself (8 or 16).
      const m = c.mipmaps[0] as { data: Uint8Array; width: number; height: number };
      const block = m.data.byteLength / (Math.ceil(m.width / 4) * Math.ceil(m.height / 4));
      const data = new Uint8Array((this.A / 4) * (this.A / 4) * block);
      a = new THREE.CompressedTexture([{ data, width: this.A, height: this.A }] as unknown as ImageData[], this.A, this.A, c.format, c.type);
      (a.userData as { bytes?: number }).bytes = data.byteLength; // the blocks go once uploaded (render/release.ts)
    } else {
      a = new THREE.DataTexture(new Uint8Array(this.A * this.A * 4), this.A, this.A);
      a.flipY = false;
    }
    a.colorSpace = tile.colorSpace;
    a.generateMipmaps = false;
    a.minFilter = a.magFilter = THREE.LinearFilter;
    a.needsUpdate = true;
    this.atlas = releaseTextureAfterUpload(a); // nothing on the CPU: tiles are copied in on the GPU
    for (const n of this.atlasNodes) n.value = a;
    this.hooks.sized?.(atlasBytes(a));
    return a;
  }

  /** Copy a tile into its slot: on the GPU; compressed ones on the WebGL2 fallback from their blocks in memory (it cannot copy compressed textures on the GPU). */
  private copyIn(t: THREE.Texture, atlas: THREE.Texture, slot: number): void {
    const pos = new THREE.Vector2((slot % this.perSide) * this.S, Math.floor(slot / this.perSide) * this.S);
    const r = this.renderer;
    if ((t as THREE.CompressedTexture).isCompressedTexture && r.backend?.isWebGLBackend && r.initTexture && r.backend.copyTextureToTexture) {
      r.initTexture(atlas);
      r.backend.copyTextureToTexture(t, atlas, null, pos);
    } else r.copyTextureToTexture(t, atlas, null, pos);
  }

  /** Every tile goes, and the atlas (far away, or the budget wants it back). */
  dropAll(): void {
    for (const s of this.slots) {
      if (s.key) this.setEntry(s.key, 0, false);
      s.key = null; s.ready = false; s.fade = 0;
    }
    this.where.clear();
    if (this.atlas) {
      for (const n of this.atlasNodes) n.value = this.placeholder;
      this.atlas.dispose();
      this.atlas = null;
    }
    if (this.granted) {
      this.granted = false;
      this.hooks.dropped();
    }
  }

  /**
   * Each frame: `cam` is the eye in the sphere's own axes, in units of its
   * radius; `pxPerRad` device pixels a radian; `now` seconds. Picks tiles
   * (every SELECT_S), starts fetches, fades tiles in.
   */
  update(cam: [number, number, number], pxPerRad: number, now: number, dt: number): void {
    this.slots.forEach((s, i) => {
      if (!s.ready || s.fade >= 1) return;
      s.fade = Math.min(1, s.fade + dt / FADE_S);
      this.setEntry(s.key!, i, true, s.fade);
    });
    if (this.broken || now - this.lastSelect < SELECT_S) return;
    const dtc = now - this.prevT;
    let ahead: [number, number, number] | null = null;
    if (this.prevCam && dtc > 0 && dtc < 2) {
      const k = 2 / dtc;
      ahead = [cam[0] + (cam[0] - this.prevCam[0]) * k, cam[1] + (cam[1] - this.prevCam[1]) * k, cam[2] + (cam[2] - this.prevCam[2]) * k];
      // Never through the globe: the point ahead stays above the ground.
      const r = Math.hypot(...ahead);
      if (r < 1.0001) ahead = ahead.map((c) => (c / r) * 1.0001) as [number, number, number];
    }
    this.prevCam = cam;
    this.prevT = now;
    this.lastSelect = now;
    const n = this.slots.length;
    const merged = new Map<string, Wanted>();
    for (const w of [...selectTiles(this.info, cam, pxPerRad, n), ...(ahead ? selectTiles(this.info, ahead, pxPerRad, n) : [])]) {
      const id = tileId(w.key), had = merged.get(id);
      if (!had || had.score < w.score) merged.set(id, w);
    }
    this.wanted = [...merged.values()].sort((a, b) => b.score - a.score).slice(0, n);
    if (this.wanted.length) this.lastWanted = now;
    else if (now - this.lastWanted > IDLE_S) {
      if (this.granted) this.dropAll();
      return;
    }
    const want = new Set(this.wanted.map((w) => tileId(w.key)));
    for (const w of this.wanted) {
      if (this.loading >= IN_FLIGHT) break;
      const id = tileId(w.key);
      if (this.where.has(id)) continue;
      // A free slot, else one holding a tile no longer wanted.
      let slot = this.slots.findIndex((s) => !s.key);
      if (slot < 0) slot = this.slots.findIndex((s) => s.key && s.ready && !want.has(tileId(s.key)));
      if (slot < 0) break;
      if (!this.grant()) return;
      this.fetch(w.key, slot);
    }
  }

  private fetch(key: TileKey, slot: number): void {
    const s = this.slots[slot];
    if (s.key) {
      this.setEntry(s.key, 0, false);
      this.where.delete(tileId(s.key));
    }
    s.key = key; s.ready = false; s.fade = 0;
    const id = tileId(key);
    this.where.set(id, slot);
    this.loading++;
    this.loads++;
    this.loader.load(this.url + tileFile(key, this.ktx ? 'ktx2' : 'jpg'), (t) => {
      this.loading--;
      if (this.slots[slot].key !== key || !this.granted) return void t.dispose(); // taken back meanwhile
      t.colorSpace = this.tileColorSpace();
      t.generateMipmaps = false;
      t.minFilter = THREE.LinearFilter;
      const atlas = this.makeAtlas(t);
      // (Both sides as booleans: a DataTexture has no isCompressedTexture at all, and undefined !== false
      // threw every JPEG tile away here once.)
      if (!!(atlas as THREE.CompressedTexture).isCompressedTexture !== !!(t as THREE.CompressedTexture).isCompressedTexture || atlas.format !== t.format || atlas.colorSpace !== t.colorSpace) {
        warnOnce('format', `planettiles: a ${this.info.name} tile is not in the atlas's format; tiles of one globe must all be JPEG or all KTX2`);
        this.slots[slot].key = null;
        this.where.delete(id);
        return void t.dispose();
      }
      try {
        this.copyIn(t, atlas, slot);
      } catch (e) {
        warnOnce('copy', `planettiles: copying a tile into the ${this.info.name} atlas failed; tiles are off for it`, e);
        this.slots[slot].key = null;
        this.where.delete(id);
        this.broken = true;
        return void t.dispose();
      }
      t.dispose();
      this.slots[slot].ready = true;
      this.setEntry(key, slot, true, 0);
    }, undefined, () => {
      this.loading--;
      if (this.slots[slot].key === key) { this.slots[slot].key = null; this.where.delete(id); }
    });
  }

  /** For space.tiles: what is wanted and held. */
  report() {
    return {
      name: this.info.name, atlas: this.atlas ? `${this.A}x${this.A}${(this.atlas as THREE.CompressedTexture).isCompressedTexture ? ' compressed' : ''}` : null, MB: Math.round(this.bytes / 1048576), ktx: this.ktx,
      wanted: this.wanted.map((w) => `${tileId(w.key)} ${w.score.toFixed(2)}`),
      held: this.slots.filter((s) => s.key).map((s) => `${tileId(s.key!)}${s.ready ? '' : ' (loading)'} ${s.fade.toFixed(2)}`),
      loads: this.loads,
    };
  }
}

const warned = new Set<string>();
/** console.warn once per kind for the page's life. */
function warnOnce(kind: string, msg: string, e?: unknown): void {
  if (warned.has(kind)) return;
  warned.add(kind);
  console.warn(msg, e ?? '');
}

/** GPU bytes of an atlas (no mips): its blocks if compressed, else four bytes a texel. */
function atlasBytes(t: THREE.Texture): number {
  if ((t as unknown as THREE.CompressedTexture).isCompressedTexture) {
    // The blocks' array is emptied once uploaded (render/release.ts): its size was kept when it was made.
    return (t.userData as { bytes?: number }).bytes ?? 0;
  }
  const img = t.image as { width: number; height: number };
  return textureBytes(img.width, img.height, false);
}

export { atlasUV };
