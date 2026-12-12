// Single ring pieces taken out of the analytic field (docs/rings.md R3): a
// piece a ship clamps on to becomes a real body, like a boulderfield boulder,
// and a piece a ship knocks out at speed is gone. Either way the field leaves
// it out for good (RingField.gone), and the save keeps the list.
//
// A taken piece as a body: an 'asteroid' round the planet on the very orbit
// the field gave it (state at the moment it is taken, turned into Kepler
// elements: the field's epicycles are Kepler's to a centimetre over a day),
// turning once an orbit about the ring's pole (ring pieces spin about as fast
// as they go round: synchronous on average), with a small working frame
// (BodyDef.frame) for the grapple's pilot. Its rock is water ice ('I'), which
// is the Water & Volatiles good as it comes.
//
// The record: `{ id, why, t }` per piece, `why` 'taken' or 'knocked'. Kept
// apart from the boulders' moved-rock record (grapple.ts MovedRock) so it can
// fold into a general captured-body record: a taken piece that has been
// pushed is also a moved rock (it is a body like any other then).
import { elementsFromState, vec3 } from './kepler';
import { pieceId, ringBasis, type RingField, type RingPiece } from './ringfield';
import type { BodyDef } from './sol';

const G = 6.674e-11;

/** Bulk density of ring pieces, kg/m3: porous water ice (Cuzzi et al. 2009: 400 - 600). */
export const ICE_DENSITY = 500;
/** Smallest piece the grapple will take, m (radius): a 2 m snowball of about 2 t. */
export const CAPTURE_MIN = 1;
/** Radius of a taken piece's working frame, m (as the boulders' BOULDER_FRAME, smaller: these are metres across). */
export const PIECE_FRAME = 2000;
/** Ring ice's colour for its body (creamy white). */
export const ICE_COLOR = 0xe9e3d6;

export const pieceMass = (s: number) => (4 / 3) * Math.PI * s * s * s * ICE_DENSITY;

/** The parts of a piece id (pieceKey), or null if it is not one. */
export function parsePieceKey(id: string): { k: number; L: number; row: number; slot: number } | null {
  const m = /^rp:(\d+):(-?\d+):(-?\d+):(\d+)$/.exec(id);
  return m ? { k: +m[1], L: +m[2], row: +m[3], slot: +m[4] } : null;
}

/** The piece with this id (gone or not), or null if there is none (an empty slot, a bad id). */
export function pieceById(F: RingField, id: string): RingPiece | null {
  const q = parsePieceKey(id);
  if (!q) return null;
  return F.cell(q.k, q.L, q.row, [], true).find((pc) => pc.slot === q.slot) ?? null;
}

/** A piece as a body round the planet `planet`, on its orbit as at time t. */
export function pieceBodyDef(F: RingField, planet: BodyDef, pc: RingPiece, t: number): BodyDef {
  const B = ringBasis(planet);
  const p = vec3(), v = vec3();
  F.position(pc, t, p, v);
  const toSys = (a: { x: number; y: number; z: number }) => vec3(
    a.x * B.x.x + a.y * B.y.x + a.z * B.z.x,
    a.x * B.x.y + a.y * B.y.y + a.z * B.z.y,
    a.x * B.x.z + a.y * B.y.z + a.z * B.z.z,
  );
  const m = pieceMass(pc.s);
  return {
    id: pieceId(pc), name: `Ring ice ${(2 * pc.s).toFixed(1)} m`, kind: 'asteroid', parent: planet.id,
    mu: G * m, radius: pc.s, color: ICE_COLOR, rock: 'I',
    elements: elementsFromState(toSys(p), toSys(v), planet.mu, t),
    // Turning once an orbit about the ring's pole (the planet's own axis: Rz(node) Rx(tilt), surface.ts bodyFrame).
    tilt: planet.tilt ?? 0, node: planet.node ?? 0,
    dayHours: (2 * Math.PI) / pc.n / 3600,
    spin0: (pc.h[0] / 2 ** 32) * 360,
    frame: PIECE_FRAME,
  };
}

/** One piece out of the field: taken by a ship (a body now) or knocked out by one. */
export interface RingGoneEntry { id: string; why: 'taken' | 'knocked'; t: number }

/** The record of pieces out of the field, kept in step with the field's `gone` set. */
export class RingRecord {
  private readonly list = new Map<string, RingGoneEntry>();
  /** Bumped on every change (for the renderer's lists). */
  version = 0;
  constructor(readonly field: RingField) {}

  add(id: string, why: RingGoneEntry['why'], t: number): void {
    const was = this.list.get(id);
    if (was && (was.why === 'taken' || why === 'knocked')) return;
    this.list.set(id, { id, why, t });
    this.field.gone.add(id);
    this.version++;
  }

  has(id: string): boolean {
    return this.list.has(id);
  }

  entries(): RingGoneEntry[] {
    return [...this.list.values()];
  }

  taken(): string[] {
    return this.entries().filter((e) => e.why === 'taken').map((e) => e.id);
  }

  /** For the save. */
  save(): RingGoneEntry[] {
    return this.entries().map((e) => ({ ...e }));
  }

  /** From the save: replaces the record. Bad entries are dropped. */
  load(data: unknown): void {
    this.clear();
    if (!Array.isArray(data)) throw new Error('ring record is not a list');
    for (const e of data as RingGoneEntry[]) {
      if (!e || typeof e.id !== 'string' || !parsePieceKey(e.id) || (e.why !== 'taken' && e.why !== 'knocked')) continue;
      this.add(e.id, e.why, Number.isFinite(e.t) ? e.t : 0);
    }
  }

  clear(): void {
    this.list.clear();
    this.field.gone.clear();
    this.version++;
  }
}
