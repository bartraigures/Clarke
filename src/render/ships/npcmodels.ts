// Models for the traffic (docs/npcs.md stage N2): one builder per NPC class,
// with variants chosen by a seed (from the ship's id), so that 400 ships do
// not all look alike. The NPC-only classes have their own models (brig.ts,
// transport.ts, sloop.ts, cutter.ts); the player's classes use theirs
// (fleetmodels.ts). Every model is a group in metres, +X forward, with a
// hidden 'plume' cone at the nozzle for render/plume.ts attachExhaust().
//
// Built models are kept as templates per class and variant and cloned for
// each ship drawn (geometry and materials shared).
import * as THREE from 'three/webgpu';
import { releaseGeometryAfterUpload } from '../release';
import { NPC_CLASSES, type NpcClassId } from '../../sim/npcclass';
import type { ClassId } from '../../sim/shipclass';
import { brigVariant, buildBrig } from './brig';
import { buildTransport, transportVariant } from './transport';
import { buildSloop, sloopVariant } from './sloop';
import { buildCutter, cutterVariant } from './cutter';
import { buildShipModel } from './fleetmodels';
import { far, farFrom, setNpcLod } from './npckit';
import { bake } from '../hullkit';
import { tagParts } from '../parttags';
import { layoutForHull } from '../../sim/damage';

export { setNpcLod, seedOf } from './npckit';

/** The classes with models of their own here. */
export const NPC_MODEL_CLASSES = ['brig', 'transport', 'sloop', 'cutter'] as const;
export type NpcModelClass = (typeof NPC_MODEL_CLASSES)[number];
const own = (c: NpcClassId): c is NpcModelClass => (NPC_MODEL_CLASSES as readonly string[]).includes(c);

/** The variant key a seed gives for a class (ships with the same key look alike). */
export function npcVariantKey(cls: NpcClassId, seed: number): string {
  const m = NPC_CLASSES[cls].model;
  switch (m) {
    case 'brig': return `brig:${seedKey(brigVariant(seed))}`;
    case 'transport': return `transport:${seedKey(transportVariant(seed))}`;
    case 'sloop': return `sloop:${seedKey(sloopVariant(seed))}`;
    case 'cutter': return `cutter:${seedKey(cutterVariant(seed))}`;
    default: return m;
  }
}
const seedKey = (o: Record<string, unknown>) => Object.entries(o).filter(([k]) => k !== 'seed').map(([, v]) => String(v)).join('-');

/** A fresh model of this class and seed (not cached). */
export function buildNpcModel(cls: NpcClassId, seed: number): THREE.Group {
  const m = NPC_CLASSES[cls].model;
  if (own(m)) {
    const g = m === 'brig' ? buildBrig({ seed }) : m === 'transport' ? buildTransport({ seed }) : m === 'sloop' ? buildSloop({ seed }) : buildCutter({ seed });
    tagParts(g, layoutForHull(NPC_CLASSES[cls].length, NPC_CLASSES[cls].nose)); // as sim/npcloose.ts npcLayout: her parts by vertex (render/parttags.ts)
    return g;
  }
  // A player's class: her own model as the near detail, and a plain tapered prism of her length far off.
  const L = NPC_CLASSES[m].length;
  const root = new THREE.Group(), near = new THREE.Group(), f = new THREE.Group();
  near.add(buildShipModel(m as ClassId));
  far.prism(f, true, -L / 2, L * 0.09, L / 2, L * 0.05, 6);
  root.add(near, f);
  near.name = 'npc-near';
  f.name = 'npc-far';
  bake(f, 1);
  f.visible = false;
  root.name = `npc-${m}`;
  root.userData.npc = { cls: m, variant: '', length: L, far: farFrom(L) };
  return root;
}

const templates = new Map<string, THREE.Group>();
/** A model for a ship: a clone of the template for her class and variant (built on first use). */
export function npcModel(cls: NpcClassId, seed: number): THREE.Group {
  const key = npcVariantKey(cls, seed);
  let t = templates.get(key);
  if (!t) templates.set(key, (t = releaseGeometryAfterUpload(buildNpcModel(cls, seed)))); // clones share its geometry (render/release.ts)
  const c = t.clone(true);
  c.userData = { ...t.userData };
  return c;
}

/** Choose near or far detail for a camera `distance` metres away. */
export const npcLod = setNpcLod;
