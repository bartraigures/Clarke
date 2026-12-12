// Cradle slots: where a host ship carries landers, one slot each, and which
// classes each slot takes (owner, 2026-12-12: the Packet one pinnace under
// her keel; the Barque a pinnace, the Lighter and a pinnace on her back).
// Pure, DOM-free; sim/fleet.ts keeps who rides on which.
//
// A slot is a docking collar on a pylon: its face (pos), the way it faces
// (axis, out of it), and the carried ship's attitude in the host's axes (q),
// which turns her port's axis (+X) to face straight back into the collar.
// Metres, the host's ship axes.
import { vec3, type Vec3 } from './kepler';
import { qrotate, type Quat } from './quat';
import { BARQUE } from './barque';
import type { ClassId } from './shipclass';

export interface CradleSlot {
  /** As shown: "cradle", "cradle 2". */
  name: string;
  pos: Vec3;
  axis: Vec3;
  /** The carried ship's attitude in the host's axes. */
  q: Quat;
  /** The classes this slot takes. */
  accepts: readonly ClassId[];
  /** Why a class it does not take is refused (the slot's own words). */
  refuse: string;
}

const S = Math.SQRT1_2;

/**
 * The Packet's lander cradle: a docking port on a short pylon under her keel,
 * between the landing-radar blisters, amidships over the hold (render/ships/
 * packet.ts: the belly tray is 9.9 m below her axis; the blisters at 2.5 m and
 * 22.5 m aft leave 14 m clear between them). It faces straight down (-z). Under
 * the keel because the roof is taken by the dorsal machinery spine, antenna and
 * radiator V, and the nose by the docking collar and grapple. The pinnace rides
 * on it crown-first, upside down, her legs out below the keel, her own x axis
 * along the Packet's +z. Metres, Packet axes.
 */
export const CRADLE: CradleSlot = {
  name: 'cradle',
  pos: vec3(-12.5, 0, -11.5),
  axis: vec3(0, 0, -1),
  /** Her +x (port side up) along the host's +z. */
  q: [0, -S, 0, S],
  accepts: ['lander'],
  refuse: 'The Packet\'s cradle takes a pinnace: a lighter is 40 m tall, 16 m across and 76 t dry, too big for it. She is flown from a station, or rides a barque',
};

/**
 * The Barque's three cradle frames on her back (sim/barque.ts BARQUE.cradle):
 * each a collar facing straight up (+z) on a frame off the spine. A carried
 * ship stands on it crown-down, her port in the collar and her base out: her
 * +x along the host's -z. The Lighter so has her heat shield facing outward.
 */
const barqueSlot = (k: number, accepts: readonly ClassId[], refuse: string): CradleSlot => ({
  name: `cradle ${k + 1}`,
  pos: vec3(BARQUE.cradle.xs[k], 0, BARQUE.cradle.top),
  axis: vec3(0, 0, 1),
  q: [0, S, 0, S],
  accepts,
  refuse,
});
export const BARQUE_CRADLES: readonly CradleSlot[] = [
  barqueSlot(0, ['lander'], 'Cradle 1 is a pinnace\'s: the middle frame (2) takes the lighter'),
  barqueSlot(1, ['lighter'], 'Cradle 2 is the lighter\'s: frames 1 and 3 take pinnaces'),
  barqueSlot(2, ['lander'], 'Cradle 3 is a pinnace\'s: the middle frame (2) takes the lighter'),
];

/** A host's slots, by class (none for a ship that carries nothing). */
export const SLOTS: Partial<Record<ClassId, readonly CradleSlot[]>> = {
  packet: [CRADLE],
  barque: BARQUE_CRADLES,
};
export const slotsOf = (cls: ClassId): readonly CradleSlot[] => SLOTS[cls] ?? [];

/** Where a carried ship's origin sits in the host's axes: her port face on the slot's, given her port (her own axes). */
export function slotOrigin(slot: CradleSlot, port: Vec3, out = vec3()): Vec3 {
  const d = qrotate(slot.q, port, vec3());
  out.x = slot.pos.x - d.x; out.y = slot.pos.y - d.y; out.z = slot.pos.z - d.z;
  return out;
}

// ------------------------------------------------------------ keep-out shapes

/** Keep-out margins round the Packet's hull, m (her port is the point steered; the pinnace's 28 m lie behind it). */
const PACKET_MARGIN = 30;

/**
 * How clear a point is of a host's structure, for the cradle autopilot
 * (sim/cradlepilot.ts): >0 clear by the margins. The point is in the host's
 * axes, from her origin; `half` is the Packet's half-length; `slot` the slot
 * being docked on (its own frame and column are not in the way).
 */
export type HostShape = (p: Vec3, slot: number) => number;

/** The Packet as a capsule along her axis: 112 m long, her hull 10 m round, the cradle and blisters 12 m under it. */
export const packetShape = (half: number): HostShape => (p) => {
  const ax = Math.min(half, Math.max(-half, p.x));
  return Math.hypot(p.x - ax, p.y, p.z) - 14 - PACKET_MARGIN;
};

const box = (p: Vec3, cx: number, cy: number, cz: number, hx: number, hy: number, hz: number) => {
  const dx = Math.abs(p.x - cx) - hx, dy = Math.abs(p.y - cy) - hy, dz = Math.abs(p.z - cz) - hz;
  return Math.max(dx, dy, dz) > 0 ? Math.hypot(Math.max(dx, 0), Math.max(dy, 0), Math.max(dz, 0)) : Math.max(dx, dy, dz);
};

/**
 * The Barque: her core (tanks, spine, bow module, drive) as a capsule 14 m
 * round, the ring as the solid disc it sweeps, the radiator wings, and the
 * other cradle frames, each as the box a carried ship fills (taken as full
 * whether anyone is on it or not), with a smaller margin so a slot's own
 * column, 24 m from the next, stays open.
 */
export const barqueShape: HostShape = (p, slot) => {
  const B = BARQUE;
  const ax = Math.min(B.bow, Math.max(B.stern, p.x));
  let d = Math.hypot(p.x - ax, p.y, p.z) - 14 - 20;
  const rho = Math.hypot(p.y, p.z);
  const ringOut = B.ring.r + B.ring.tube;
  const ring = Math.max(Math.abs(p.x - B.ring.x) - B.ring.tube - 1, rho - ringOut);
  d = Math.min(d, ring - 12);
  const R = B.radiators;
  for (const s of [1, -1]) d = Math.min(d, box(p, (R.x0 + R.x1) / 2, (s * (R.y0 + R.y1)) / 2, 0, (R.x1 - R.x0) / 2, (R.y1 - R.y0) / 2, 1) - 20);
  B.cradle.xs.forEach((x, k) => {
    if (k !== slot) d = Math.min(d, box(p, x, 0, B.cradle.top + 22, 11, 11, 22) - 4);
  });
  return d;
};

/** The keep-out shape of a host of this class. */
export const hostShape = (cls: ClassId, noseTip: number): HostShape => (cls === 'barque' ? barqueShape : packetShape(Math.max(Math.abs(noseTip), 58)));
