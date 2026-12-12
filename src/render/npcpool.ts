// Models for the ships drawn near the player (docs/npcs.md N2): every ship
// the near field has promoted (sim/nearfield.ts: up to 10 moving and 30
// lying still), plus the one ship marked (gone to, held beside or looked at)
// when she is not among them. Each is a clone of her class's template for her
// variant (render/ships/npcmodels.ts, seed from her id) with an exhaust of the
// shared look and no light of its own.
//
// Models are pooled by variant: a ship that leaves gives hers back, the next
// ship of that variant takes it; at most FREE_PER_KEY wait per variant and
// FREE_MAX in all, the rest are dropped (their geometry and materials are the
// template's, shared, so nothing is disposed). Nothing is allocated per frame
// for a ship already drawn.
import * as THREE from 'three/webgpu';
import type { Quat } from '../sim/quat';
import type { Vec3 } from '../sim/kepler';

export const FREE_PER_KEY = 2;
export const FREE_MAX = 16;

export interface PoolItem {
  key: string;
  model: THREE.Group;
}

/** A pool of models keyed by variant, lent to ships by id. `make` builds one; `drop` lets one go for good. */
export class ModelPool<T extends PoolItem> {
  /** Lent out, by ship id. */
  readonly lent = new Map<string, T>();
  /** Waiting, by variant key. */
  readonly free = new Map<string, T[]>();
  made = 0;
  dropped = 0;
  constructor(private make: (key: string) => T, private dropFn: (item: T) => void) {}

  /** The model for this ship (the one she has, or one of her variant). */
  take(id: string, key: string): T {
    const had = this.lent.get(id);
    if (had && had.key === key) return had;
    if (had) this.give(id);
    const list = this.free.get(key);
    let item = list?.pop();
    if (!item) { item = this.make(key); this.made++; }
    this.lent.set(id, item);
    return item;
  }

  /** She is no longer drawn: her model waits for another ship, or is dropped past the caps. */
  give(id: string): void {
    const item = this.lent.get(id);
    if (!item) return;
    this.lent.delete(id);
    item.model.visible = false;
    let list = this.free.get(item.key);
    if (!list) this.free.set(item.key, (list = []));
    if (list.length >= FREE_PER_KEY || this.freeCount() >= FREE_MAX) {
      this.dropFn(item);
      this.dropped++;
      return;
    }
    list.push(item);
  }

  /** Give back every lent model whose ship is not in `keep`. */
  keepOnly(keep: Set<string>): void {
    for (const id of [...this.lent.keys()]) if (!keep.has(id)) this.give(id);
  }

  freeCount(): number {
    let n = 0;
    for (const l of this.free.values()) n += l.length;
    return n;
  }
}

/**
 * Place a model for a ship at system-frame position `pos` with attitude `q`
 * ([x, y, z, w], ship axes to system axes, nose +x), in a scene drawn relative
 * to the camera at `cam`. Returns her distance from the camera, m.
 */
export function placeModel(model: THREE.Object3D, pos: Vec3, q: Quat, cam: Vec3): number {
  const x = pos.x - cam.x, y = pos.y - cam.y, z = pos.z - cam.z;
  model.position.set(x, y, z);
  model.quaternion.set(q[0], q[1], q[2], q[3]);
  return Math.hypot(x, y, z);
}
