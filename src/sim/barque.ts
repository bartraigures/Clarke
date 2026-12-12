// The Barque: an interplanetary exploration mother ship (docs/barque.md;
// art/concepts/barque-hero.png and barque-ortho.png, approved by the owner).
// Her layout in metres, shared by the model (render/ships/barque.ts), the
// cradles (sim/cradles.ts), the cradle autopilot's keep-out shape and the
// carriers' great berths (sim/carrier.ts). Pure, DOM-free.
//
// Ship axes as for every ship: +X the bow, +Y port, +Z up. Her cradles are on
// her back (+Z), so the landers she carries stand up off her spine.
//
// From the stern forward, 180 m in all:
//   - three torch bells in a triangle (x -90 to -83) on a drive block, a
//     shadow shield, and the thrust frame;
//   - two radiator wings in the XY plane, on lattice booms between the tanks,
//     each 36 m along and 24 m out (16 m to 40 m from her axis): sized to a
//     torch drive, as the Packet's are, where the concept had solar panels;
//   - four foil-wrapped propellant tanks on the diagonals round the spine;
//   - the still hub and the spinning habitat ring, 53 m across;
//   - the open truss spine with three cradle frames on its back: a pinnace,
//     the Lighter, a pinnace;
//   - the bow module (bridge, labs, the survey kit: a radar dish, a telescope
//     barrel and a probe launcher rack) and her docking port at the bow tip.
import { vec3 } from './kepler';

export const BARQUE = {
  /** Overall length, bell exits to the docking port face, m. */
  length: 180,
  /** Bell exit plane (x) and the docking port face (x), m. */
  stern: -90,
  bow: 90,
  /** The open truss spine: square section, half its width, and its ends, m. */
  spine: { half: 2, x0: -66, x1: 68 },
  /** Propellant tanks: four on the diagonals, each centred `off` along y and z from her axis. */
  tanks: { x0: -62, x1: -30, r: 4.5, off: 6.6 },
  /** Radiator wings, in the XY plane: x span, and from `y0` to `y1` out from her axis on each side. */
  radiators: { x0: -66, x1: -30, y0: 16, y1: 40 },
  /** The habitat ring: centre (x), the tube's centre radius and the tube's radius; the floor the crew stands on. */
  ring: { x: -14, r: 24.4, tube: 2.3, floor: 26 },
  /** The bow module: from x0 to x1, half its width and height. */
  module: { x0: 68, x1: 86, half: 6 },
  /** Cradle frames: the collar faces, x along her spine, `top` m up from her axis. */
  cradle: { xs: [6, 30, 54] as const, top: 7 },
} as const;

/** Spin of her habitat ring at its floor, as a fraction of standard gravity. */
export const RING_G = 0.35;
const G0 = 9.81;

/** The ring's spin rate for `g` (in standard gravities) at its floor, rad/s. */
export const ringRate = (g = RING_G, floor: number = BARQUE.ring.floor): number => Math.sqrt((g * G0) / floor);
/** The same as turns a minute. */
export const ringRpm = (g = RING_G, floor: number = BARQUE.ring.floor): number => (ringRate(g, floor) * 60) / (2 * Math.PI);
/** The ring's angle about her spine at time t (s), radians in [0, 2 pi). */
export const ringAngle = (t: number, rate = ringRate()): number => {
  const turn = 2 * Math.PI;
  // Whole turns are dropped first, so the angle keeps its precision at the large times of a long game.
  const period = turn / rate;
  return ((t - Math.floor(t / period) * period) * rate) % turn;
};

/** Her docking port: at the bow tip, facing forward. */
export const BARQUE_PORT = { pos: vec3(BARQUE.bow, 0, 0), axis: vec3(1, 0, 0) };

/**
 * How far from her own axis anything of hers reaches, m, with a Lighter
 * (40 m from her port to her shield) standing on the middle cradle: the
 * radius a berth must leave clear round her (sim/carrier.ts great berths).
 */
export const BARQUE_ENVELOPE = 48;
