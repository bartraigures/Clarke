// Tiled planet photographs at run time (render/tilemath.ts has the sums,
// tools/tiles/build.mjs cuts the tiles).
//
// A tiled globe's material samples a whole-globe base (4096 wide, mipmapped:
// the "full" map main.ts loads, or the small one) everywhere, and over it the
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
// `mayCreate` asks before the atlas is made.
import * as THREE from 'three/webgpu';
import { clamp, dFdx, dFdy, float, floor, int, ivec2, length, log2, max, mix, round, texture, textureLoad, uv, vec2, vec4 } from 'three/tsl';
import { releaseTextureAfterUpload } from './release';
import { textureBytes } from './membudget';
import { atlasUV, indirectionLayout, selectTiles, tileFile, tileId, type TileInfo, type TileKey, type Wanted } from './tilemath';

export const FADE_S = 0.4;
export const IDLE_S = 10;
export const SELECT_S = 0.25;
/** Fetches at once per globe. */
export const IN_FLIGHT = 3;

type V4 = THREE.Node<'vec4'>;

/** Atlas side in pixels for `slots` slots a side. */
export const atlasSize = (info: TileInfo, slots: number) => (info.tile + 2 * info.pad) * slots;

/** Slots a side for a memory budget: 4 (16 tiles, 68 MB) on a desktop, 3 (9 tiles, 38 MB) under 600 MB. */
export const slotsFor = (budgetBytes: number) => (budgetBytes < 600 * 1048576 ? 3 : 4);

function blank(colour: boolean, v = 255): THREE.DataTexture {
  const t = new THREE.DataTexture(new Uint8Array([v, v, v, 255]), 1, 1);
  t.colorSpace = colour ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.needsUpdate = true;
  return t;
}

interface Slot { key: TileKey | null; ready: boolean; fade: number }

export class TiledMap {
  readonly S: number;
  readonly A: number;
  /** The sampled colour (linear), for a material's colour or opacity. */
  readonly sample: V4;
  /** The base node: main.ts points it at the whole-globe picture shown (base, small map, or white). */
  readonly base: THREE.TextureNode;
  private atlasNodes: THREE.TextureNode[] = [];
  private placeholder: THREE.DataTexture;
  readonly white: THREE.DataTexture;
  atlas: THREE.DataTexture | null = null;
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
  private loader = new THREE.TextureLoader();
  /** The last selection, for space.tiles. */
  wanted: Wanted[] = [];
  loads = 0;

  constructor(
    readonly info: TileInfo,
    /** Folder URL of the tiles, ending in '/'. */
    readonly url: string,
    readonly colour: boolean,
    readonly perSide: number,
    private renderer: { copyTextureToTexture(a: THREE.Texture, b: THREE.Texture, r: null, p: THREE.Vector2): void },
    private hooks: { mayCreate: (bytes: number) => boolean; dropped: () => void } = { mayCreate: () => true, dropped: () => {} },
  ) {
    this.S = info.tile + 2 * info.pad;
    this.A = atlasSize(info, perSide);
    this.slots = Array.from({ length: perSide * perSide }, () => ({ key: null, ready: false, fade: 0 }));
    this.layout = indirectionLayout(info);
    this.indData = new Uint8Array(this.layout.width * this.layout.height * 4);
    this.ind = new THREE.DataTexture(this.indData, this.layout.width, this.layout.height);
    this.ind.magFilter = this.ind.minFilter = THREE.NearestFilter;
    this.ind.generateMipmaps = false;
    this.ind.needsUpdate = true;
    this.placeholder = blank(colour, 0);
    this.white = blank(colour);
    this.base = texture(this.white, uv()) as unknown as THREE.TextureNode;
    this.sample = this.build();
  }

  /** The shader graph: base, then each level's tile mixed over it. */
  private build(): V4 {
    const info = this.info, T = info.tile, S = this.S, A = this.A, N = info.levels.length;
    const st = uv();
    let col = this.base as unknown as V4;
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
      const node = texture(this.placeholder, at).level(int(0)) as unknown as THREE.TextureNode;
      this.atlasNodes.push(node);
      const lod = lodFull.sub(N - 1 - i);
      const w = e.b.mul(e.a).mul(clamp(float(1.25).sub(lod), 0, 1));
      col = mix(col, node as unknown as V4, w) as unknown as V4;
    });
    return vec4(col) as unknown as V4;
  }

  /** GPU bytes held (the atlas; the indirection table is a few hundred bytes). */
  get bytes(): number { return this.atlas ? textureBytes(this.A, this.A, false) : 0; }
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

  private makeAtlas(): boolean {
    if (this.atlas) return true;
    if (!this.hooks.mayCreate(textureBytes(this.A, this.A, false))) return false;
    const a = new THREE.DataTexture(new Uint8Array(this.A * this.A * 4), this.A, this.A);
    a.colorSpace = this.colour ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    a.generateMipmaps = false;
    a.minFilter = a.magFilter = THREE.LinearFilter;
    a.flipY = false;
    a.needsUpdate = true;
    this.atlas = releaseTextureAfterUpload(a); // nothing on the CPU: tiles are copied in on the GPU
    for (const n of this.atlasNodes) n.value = a;
    return true;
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
    if (now - this.lastSelect < SELECT_S) return;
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
      if (this.atlas) this.dropAll();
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
      if (!this.makeAtlas()) return;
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
    this.loader.load(this.url + tileFile(key), (t) => {
      this.loading--;
      if (this.slots[slot].key !== key || !this.atlas) return void t.dispose(); // taken back meanwhile
      t.colorSpace = this.atlas.colorSpace;
      t.generateMipmaps = false;
      t.minFilter = THREE.LinearFilter;
      const sx = slot % this.perSide, sy = Math.floor(slot / this.perSide);
      this.renderer.copyTextureToTexture(t, this.atlas, null, new THREE.Vector2(sx * this.S, sy * this.S));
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
      name: this.info.name, atlas: this.atlas ? `${this.A}x${this.A}` : null, MB: Math.round(this.bytes / 1048576),
      wanted: this.wanted.map((w) => `${tileId(w.key)} ${w.score.toFixed(2)}`),
      held: this.slots.filter((s) => s.key).map((s) => `${tileId(s.key!)}${s.ready ? '' : ' (loading)'} ${s.fade.toFixed(2)}`),
      loads: this.loads,
    };
  }
}

export { atlasUV };
