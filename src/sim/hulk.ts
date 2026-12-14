// A derelict hulk to shoot at (docs/privateer.md stage P2): an old brig's
// hull, gutted and cold, placed on the player's own orbit a set distance
// ahead of her (`space.combat.hulk(km)`). A stand-in Body like the 'npc:' and
// 'fleet:' ones (sim/npcmeet.ts, sim/rendezvous.ts): no mass, no sphere,
// Kepler rails round the player's body, so the autopilot could go to her. She
// has a brig's parts (sim/damage.ts layoutForHull) and takes damage like any
// ship; she never moves of her own accord and never jinks. Not saved: a
// practice target. Pure, DOM-free.
import { elementsFromState, stateAt, vec3, type Elements, type Vec3 } from './kepler';
import type { Body } from './system';
import type { Quat } from './quat';
import { hitAt, layoutForHull, soundParts, type Conditions, type HitReport, type PartLayout } from './damage';
import { NPC_CLASSES } from './npcclass';
import { markBlow, type Mark, type MarkHolder } from './hitmarks';
import { hullFor } from './hulls';

export const HULK_PREFIX = 'hulk:';
export const isHulkBody = (b: Body | null | undefined): boolean => !!b && b.def.kind === 'ship' && b.def.id.startsWith(HULK_PREFIX);

export interface Hulk {
  id: string;
  name: string;
  body: Body;
  parts: Conditions;
  layout: PartLayout;
  length: number;
  /** Her attitude (ship axes to system axes), fixed as she was left; set by whoever places her. */
  q?: Quat;
  /** The marks on her hull (sim/hitmarks.ts), her axes; not saved, as she is not. */
  marks: Mark[];
}

/** Her marks with what places them (a brig's hull spheres, her layout, her attitude). */
export const hulkMarks = (h: Hulk): MarkHolder => ({ list: h.marks, hull: hullFor('hulk'), layout: h.layout, q: h.q ?? null });

/**
 * A blow on her (a ship rammed her, sim/shiphit.ts): `damage` of her hull on
 * the parts nearest `at` (her axes), and its mark there, on the side facing
 * `nSys` (her outward normal at the touch, system axes); `energy` J.
 */
export function strikeHulk(h: Hulk, at: Vec3, damage: number, nSys: Vec3, energy: number, t: number): HitReport {
  const rep = hitAt(h.parts, h.layout, at, damage);
  if (damage > 0) markBlow(hulkMarks(h), at, nSys, energy, rep.hull, t, rep);
  return rep;
}

/** Her mass, kg: a brig's dry hull (gutted: no propellant, no cargo). */
export const HULK_MASS = NPC_CLASSES.brig.dryTonnes * 1000;

/** She is knocked at t: her state relative to her parent just after it (r, v); a new orbit from there. */
export function knockHulk(h: Hulk, t: number, r: Vec3, v: Vec3): void {
  h.body.def = { ...h.body.def, elements: elementsFromState(r, v, h.body.orbitMu, t) };
  placeHulk(h.body, t);
}

/**
 * A hulk on the orbit of a ship at r, v (relative to `parent`) at t, `ahead`
 * metres further along it (the place the ship will reach after ahead / speed
 * seconds), so she lies dead ahead in the same orbit.
 */
export function makeHulk(n: number, parent: Body, r: Vec3, v: Vec3, t: number, ahead: number): Hulk {
  const mu = parent.def.mu;
  const el = elementsFromState(r, v, mu, t);
  const speed = Math.hypot(v.x, v.y, v.z) || 1;
  const p = vec3(), q = vec3();
  stateAt(el, mu, t + ahead / speed, p, q);
  const hel: Elements = elementsFromState(p, q, mu, t);
  const brig = NPC_CLASSES.brig;
  const id = `${HULK_PREFIX}${n}`;
  const body: Body = {
    def: { id, name: `Hulk ${n}`, kind: 'ship', parent: parent.def.id, mu: 0, radius: brig.length / 2 + 4, color: 0x777777, elements: hel },
    parent, children: [], orbitMu: mu, soi: 0, pos: vec3(), vel: vec3(), relPos: vec3(p.x, p.y, p.z), relVel: vec3(q.x, q.y, q.z),
  };
  placeHulk(body, t);
  return { id, name: `Hulk ${n}`, body, parts: soundParts(), layout: layoutForHull(brig.length, brig.nose), length: brig.length, marks: [] };
}

/** Her place relative to her parent at t. */
export function hulkState(h: Hulk, t: number, r = vec3(), v = vec3()): { r: Vec3; v: Vec3 } {
  stateAt(h.body.def.elements!, h.body.orbitMu, t, r, v);
  return { r, v };
}

/** Bring her body up to t (her parent placed already). */
export function placeHulk(b: Body, t: number): void {
  stateAt(b.def.elements!, b.orbitMu, t, b.relPos, b.relVel);
  const P = b.parent!;
  b.pos.x = P.pos.x + b.relPos.x; b.pos.y = P.pos.y + b.relPos.y; b.pos.z = P.pos.z + b.relPos.z;
  b.vel.x = P.vel.x + b.relVel.x; b.vel.y = P.vel.y + b.relVel.y; b.vel.z = P.vel.z + b.relVel.z;
}
