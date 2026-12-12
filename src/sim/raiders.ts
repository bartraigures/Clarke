// The armed classes' figures and layout (docs/privateer.md, stage P0): the
// privateer and her small sister the lugger. Plain numbers, metres and tonnes,
// ship axes (+X the bow, +Y port, +Z up), origin amidships; render/ships/
// privateer.ts and lugger.ts draw exactly these. Pure, DOM-free.
//
// The privateer (docs 3.1): she must catch traders and stop them without
// wrecking them, so she is light and fast for a long-haul ship.
//  - 96 m, 900 t dry: structure and spine 230, drive 200, tanks 155, crew
//    decks for 60 with six months' stores 150, and the hull's share of the
//    arms (mounts, power, the hot cooling loop, magazines' structure,
//    radiators, sensors) 165. The guns, turrets, drones, the clamp and the
//    heat sink themselves are fitted items (sim/arms.ts) whose mass comes on
//    top, like cargo: fully armed she carries about 160 t of them.
//  - Tanks: 10,000 km/s on the torch's 10,000 km/s exhaust, empty: 1,546 t of
//    propellant, 2,446 t full.
//  - Drive: 2.5 g full with an empty hold (60 MN); with her 150 t hold full,
//    2.35 g. She out-accelerates every trader and roughly matches the Revenue
//    cutter's 2 g.
//  - Crew 40, and berths for 20 more as prize crews (each prize needs 4 to 10).
//  - Price 900,000 cr (the Packet is 1.5 million for 1,800 t).
//
// The lugger (docs 3.7, "a cheap first privateer"): 60 m, 2 g, 15 crew. On the
// same rules, between the NPC sloop (64 m, 420 t) and the revenue cutter (58 m,
// 380 t):
//  - 360 t dry: an open truss round four tanks 60, drive and shield 90, tanks
//    44, the crew module for 20 with stores 80, mounts and cooling 50,
//    systems and thrusters 36.
//  - Tanks 8,000 km/s (441 t of propellant, 801 t full), drive 2 g (15.7 MN).
//  - Hold 60 t: stores, and a little plunder.
//  - Price 300,000 cr: on the privateer's 1,000 cr a tonne less a third,
//    because she is the small first ship.
//
// Where they are sold (docs 3.1): only at yards whose authority issues
// letters of marque. Letters come with stage P4 (sim/law.ts, not built); until
// then High Dock and Mars Roads build them. P4 must turn this list into "any
// yard whose authority issues letters" (PRIVATEER_YARDS).
import { vec3 } from './kepler';

const G = 9.81;

/** Yards that build privateers and luggers until letters of marque exist (stage P4 replaces this rule). */
export const PRIVATEER_YARDS: readonly string[] = ['highdock', 'marsroads'];
export const RAIDER_YARD_NOTE = 'Privateers and luggers are built only at High Dock and Mars Roads';

export const PRIVATEER = {
  length: 96,
  /** The docking port's face (the telescoping tube's end, at the clamp's centre) and the drive bell's lip. */
  bow: 48,
  stern: -48,
  dryTonnes: 900,
  holdTonnes: 150,
  dvCapacity: 1e7,
  accel: 2.5 * G,
  crew: 40,
  prizeCrew: 20,
  price: 900_000,
  /** Her docking port: the boarding tube's end, a little above her axis (the coilgun's muzzle is below it). */
  port: { pos: vec3(48, 0, 1.6), axis: vec3(1, 0, 0) },
  /** Her parts along x, m (render/ships/privateer.ts). */
  shield: { x: -40, r: 8.5 },
  tanks: { x0: -37, x1: -24 },
  drum: { x0: -24, x1: -12, r: 7 },
  /** The open truss spine from the crew drum to the forward block; aft of the drum a thrust tube carries the tanks and the drive. */
  spine: { x0: -24, x1: 14, half: 4.2 },
  /** The coil stack and muzzle: along her axis, below the docking tube. */
  coil: { x0: -11, x1: 38.3, z: -2.3, r: 1.15 },
  block: { x0: 12, x1: 38, half: 4.6 },
  clamp: { x: 38.6, reach: 46, z: 1.6 },
  /** Hull spheres for station collisions: drive and shield, tanks, drum, spine, the forward block, the clamp, the tube. */
  hull: [
    { at: vec3(-42, 0, 0), r: 8.5 },
    { at: vec3(-31, 0, 0), r: 7.5 },
    { at: vec3(-18, 0, 0), r: 7.5 },
    { at: vec3(-6, 0, 0), r: 6 },
    { at: vec3(5, 0, 0), r: 6 },
    { at: vec3(17, 0, 0), r: 6.5 },
    { at: vec3(28, 0, 0), r: 6.5 },
    { at: vec3(37, 0, 0.5), r: 5 },
    { at: vec3(43.5, 0, 1.6), r: 4 },
    { at: vec3(47.2, 0, 1.6), r: 1.4 },
  ],
} as const;

export const LUGGER = {
  length: 60,
  bow: 30,
  stern: -30,
  dryTonnes: 360,
  holdTonnes: 60,
  dvCapacity: 8e6,
  accel: 2 * G,
  crew: 15,
  prizeCrew: 5,
  price: 300_000,
  port: { pos: vec3(30, 0, 0), axis: vec3(1, 0, 0) },
  shield: { x: -25, r: 5.5 },
  /** The open truss round the tanks: x span and half-sizes across (y) and up (z). */
  truss: { x0: -24, x1: 2, hy: 3.8, hz: 7.2 },
  tanks: { xs: [-16.5, -7] as readonly number[], z: 3.4, r: 3.3 },
  module: { x0: 2, x1: 22, hy: 4, hz: 4.5 },
  clamp: { x: 24.5, reach: 28.5 },
  hull: [
    { at: vec3(-27, 0, 0), r: 5.5 },
    { at: vec3(-18, 0, 0), r: 7 },
    { at: vec3(-8, 0, 0), r: 7 },
    { at: vec3(2, 0, 0), r: 6 },
    { at: vec3(12, 0, 0), r: 6 },
    { at: vec3(20, 0, 0), r: 5 },
    { at: vec3(26, 0, 0), r: 3.5 },
    { at: vec3(29.3, 0, 0), r: 1.2 },
  ],
} as const;
