// Every class's hull as a set of spheres (ship axes: +X the nose, origin as
// her model's), for hitting stations (collision.ts), ring pieces
// (ringhit.ts) and other ships (shiphit.ts). Taken from the builders in
// render/ships/*.ts and the class figures; each hull ends in a small sphere at
// her docking port's face, so a ship latching at a port never touches the
// structure round it (a station's face is COLLAR, 4 m, behind its port).
//
// Approximations, by intent:
//  - Radiator wings are rows of spheres in the plane of the wing, as thick as
//    they are spaced (a few metres either side of a panel a few cm thick).
//  - NPC classes have variants (wings up and down as well as to the sides, a
//    vee instead of level wings): the hulls carry the common level pair only.
//  - The barque's habitat ring is a ring of 30 spheres round her spine; they
//    carry the ring's spin (`spin`, rad/s about +X), so a touch against it
//    is met by a surface moving at 9.5 m/s.
//  - Legs, masts, dishes and whip aerials are left out.
// Pure, DOM-free.
import { vec3, type Vec3 } from './kepler';
import { qrotate } from './quat';
import { HULL } from './collision';
import { BARQUE, ringRate } from './barque';
import { LUGGER, PRIVATEER } from './raiders';
import { WHALER, WHALER_PORT, headBot, headHalf, headTop } from './whaler';
import { slotOrigin, type CradleSlot } from './cradles';

/** A hull sphere: centre (ship axes, m) and radius; `spin`, if set, the rate it turns about her +X axis, rad/s (a habitat ring). */
export interface HullSphere { at: Vec3; r: number; spin?: number }

const S = (x: number, r: number, y = 0, z = 0): HullSphere => ({ at: vec3(x, y, z), r });

/** Spheres of radius r along her axis from x0 to x1, no further apart than r. */
const line = (x0: number, x1: number, r: number): HullSphere[] => {
  const n = Math.max(1, Math.ceil((x1 - x0) / r));
  return Array.from({ length: n + 1 }, (_, i) => S(x0 + ((x1 - x0) * i) / n, r));
};

/** A flat wing in the XY plane from x0 to x1 and y0 to y1 out from her axis (both sides), as nx by ny spheres of radius r. */
function wings(x0: number, x1: number, y0: number, y1: number, nx: number, ny: number, r: number): HullSphere[] {
  const out: HullSphere[] = [];
  for (const s of [1, -1]) {
    for (let i = 0; i < nx; i++) {
      for (let j = 0; j < ny; j++) {
        const x = nx === 1 ? (x0 + x1) / 2 : x0 + r + ((x1 - x0 - 2 * r) * i) / (nx - 1);
        const y = ny === 1 ? (y0 + y1) / 2 : y0 + Math.min(r, (y1 - y0) / 2) + ((y1 - y0 - 2 * Math.min(r, (y1 - y0) / 2)) * j) / (ny - 1);
        out.push(S(x, r, s * y));
      }
    }
  }
  return out;
}

/** The barque (sim/barque.ts): drive, shield, tanks, spine, bow module, the spinning ring, two radiator wings. */
function barqueHull(): HullSphere[] {
  const B = BARQUE;
  const out: HullSphere[] = [
    // Bells and drive block aft of the shadow shield (9.5 m round at x -68).
    S(-86, 6.5), S(-78, 7.5), S(-69, 9.5),
    // Four tanks on the diagonals, 6.6 m off each way, 4.5 m round: 13.8 m from her axis.
    S(-58, 13.8), S(-46, 13.8), S(-34, 13.8),
    // The open spine (4 m square) with the hub and the cradle frames on its back (a frame stands 7 m up).
    ...line(-24, 60, 6).map((s) => ({ ...s, r: 5 })),
    // Bow module (12 m square, 68-86): its corners are 8.5 m off her axis.
    S(71, 8.5), S(80, 8.5),
    // Docking collar at the bow tip.
    S(87.2, 2.5), S(89, 1),
  ];
  // Habitat ring: 30 spheres of 3.6 m round her spine (the tube is 2.3 m round, the floor 26 m out), turning with it.
  const n = 30, w = ringRate();
  for (let k = 0; k < n; k++) {
    const a = (2 * Math.PI * k) / n;
    out.push({ at: vec3(B.ring.x, B.ring.r * Math.cos(a), B.ring.r * Math.sin(a)), r: 3.6, spin: w });
  }
  // Radiator wings: 36 m along, 16-40 m out, both sides.
  out.push(...wings(B.radiators.x0, B.radiators.x1, B.radiators.y0, B.radiators.y1, 4, 3, 6));
  return out;
}

/**
 * The whaler (sim/whaler.ts), mouth shut and radiators out: the armoured head
 * as a block of spheres 8 m round, the throat and the melt plant, three pairs
 * of water tanks, the crew module, the propellant tanks round the spine, the
 * shadow shield and the torch, the two radiator wings, and the docking boom
 * over the head out to her collar.
 */
function whalerHull(): HullSphere[] {
  const W = WHALER, out: HullSphere[] = [];
  // Head: the long oval, 110 m from x 40 to 150, filled by rows of spheres across each station (sim/whaler.ts shape);
  // the throat and crushers lie inside its back.
  for (let x = 38; x <= 146; x += 9) {
    const top = headTop(x), bot = headBot(x), w = headHalf(x);
    const r = Math.min(9, (top - bot) / 2 - 0.5), zc = (top + bot) / 2;
    const n = Math.max(1, Math.ceil((2 * (w - r)) / (1.4 * r)));
    for (let i = 0; i <= n; i++) {
      const y = -(w - r) + (2 * (w - r) * i) / n;
      for (const z of (top - bot) / 2 > r + 1 ? [zc - ((top - bot) / 2 - r) * 0.9, zc + ((top - bot) / 2 - r) * 0.9] : [zc]) out.push(S(x, r, y, z));
    }
  }
  // Along her axis, one sphere to a station (damageshow.ts reads these as her body):
  // the melt plant, the water-tank section, the crew module, the propellant tanks, shield and torch.
  out.push(S(36, 12.5), S(24, 12.5));
  for (let x = W.water.x1 - 6; x > W.water.x1 - W.water.pairs * W.water.len; x -= 9.5) out.push(S(x, 12));
  out.push(S(-64, 8, 0, 1), S(-71, 8, 0, 1));
  for (const x of [-81, -90, -100]) out.push(S(x, W.prop.off * Math.SQRT2 + W.prop.r));
  out.push(S(-107, W.shield.r), S(-113, 6), S(-120, 6.5), S(-127, 6.5));
  // The water tanks' outer sides, beyond the body spheres (16 m tanks either side of the spine reach 18.5 m out).
  for (let x = W.water.x1 - 5; x > W.water.x1 - W.water.pairs * W.water.len + 4; x -= 8) for (const s of [1, -1]) out.push(S(x, 5, s * 14.5, 0));
  // Radiator wings: 38 m along, 13-41 m out, both sides.
  out.push(...wings(W.radiators.x0, W.radiators.x1, W.radiators.y0, W.radiators.y1, 4, 3, 6));
  // The boom over the head, out to the collar.
  for (let x = W.boom.x0 + 2; x < W.boom.x1 - 3; x += 4) out.push(S(x, 2.5, 0, W.boom.z));
  out.push(S(WHALER_PORT.pos.x - 1.6, 2, 0, W.boom.z), S(WHALER_PORT.pos.x - 0.7, 0.9, 0, W.boom.z));
  return out;
}

/** Hulls by class id (the player's classes, the NPC-only ones, and the hulk, a brig's). */
export const HULLS: Record<string, readonly HullSphere[]> = {
  packet: HULL,
  // Hoy (sim/tug.ts TUG_LAYOUT): nozzles at -20, her spine and crew module, the capture ring (5 m) and port at 17.
  hoy: [...line(-19, 11, 4.5), S(15, 4.5), S(17.6, 2.5)],
  // Pinnace (render/ships/lander.ts): descent stage and tanks, crew module, port at the crown, 17.4.
  lander: [S(-7, 6), S(0, 5.5), S(7, 4.5), S(12.5, 3.5), S(16.4, 1)],
  // Lighter (shipclass.ts LIGHTER): shield face at -12, 8 m round at the shoulder, the cone to 7 m, port at 28.
  lighter: [S(-5, 7.5), S(3, 7), S(11, 7), S(18.5, 6.5), S(24.5, 3.5), S(27.2, 0.8)],
  // Tender (render/ships/airlander.ts buildTender): the Lighter's spheres, 1.5 times as big (shipclass.ts TENDER_SCALE).
  tender: [S(-7.5, 11.25), S(4.5, 10.5), S(16.5, 10.5), S(27.75, 9.75), S(36.75, 5.25), S(40.8, 1.2)],
  // Gig (render/ships/gig.ts): a flying wing 16 m long and 26 m across, about 1.5 m thick: the centre body and each wing.
  gig: [S(-6, 2.5), S(-2, 3), S(2.5, 2.5), S(5.5, 1.2), S(-5, 3, 6), S(-5, 3, -6), S(-6.5, 2, 11), S(-6.5, 2, -11)],
  barque: barqueHull(),
  whaler: whalerHull(),
  privateer: PRIVATEER.hull,
  lugger: LUGGER.hull,
  // Brig (render/ships/brig.ts): bells, shield (11.5), four tanks (11.6 out), the hold of pods, the habitat (18 x 16), collar at 85.
  brig: [
    S(-80, 5), S(-72, 6.5), S(-63, 11.5), S(-54, 12), S(-43, 12),
    ...line(-30, 26, 14).map((s) => ({ ...s, r: 10 })), S(37, 10),
    S(47, 11.5), S(59, 11.5), S(70, 11.5), S(78, 7.5), S(82.8, 3.2), S(84.7, 1.2),
    ...wings(-59, -37, 11.7, 25.3, 2, 2, 5.5),
  ],
  // Transport (render/ships/transport.ts): bells (exit -140), shield 15, engine block (22 m square), tanks, 182 m of
  // container racks (about 10 m round), the habitat (32 x 22), collar at 140; radiator wings 13-28 m out.
  transport: [
    S(-134, 7), S(-126, 10), S(-116, 15), S(-100, 14), S(-88, 14),
    ...line(-76, 92, 14).map((s) => ({ ...s, r: 10.5 })),
    S(110, 17), S(124, 17), S(130, 11), S(137.8, 3), S(139.6, 1.2),
    ...wings(-106, -76, 13.2, 27.8, 3, 2, 7.5),
  ],
  // Sloop (render/ships/sloop.ts): one bell (exit -32), shield 5.2, tanks 6.6 out, the hold, the crew module (4.2), collar at 32.
  sloop: [
    S(-29, 2.8), S(-24, 4.2), S(-18.5, 5.5), S(-11, 7), S(-4, 7), S(4, 5.5), S(11, 5.5), S(18.5, 5), S(25, 4.8), S(29.6, 2.2), S(31.4, 0.8),
    ...wings(-14, -3, 6.6, 12.8, 2, 1, 3.6),
  ],
  // Cutter (render/ships/cutter.ts): one bell (exit -29), shield 6.2, deep tanks (6.3 out), crew hull (4.4), the
  // debris-shield cone forward to the port at 29; radiator wings 8-17.7 m out.
  cutter: [
    S(-26.5, 3.2), S(-21.5, 6.2), S(-16, 6.5), S(-9.5, 6.5), S(-2, 5), S(5, 5), S(12, 4.8), S(18.5, 4), S(23.5, 2.8), S(27, 1.6), S(28.6, 0.6),
    ...wings(-18.7, -7.7, 8.15, 17.65, 2, 2, 3.4),
  ],
};
/** The practice hulk is a gutted brig. */
HULLS.hulk = HULLS.brig;

/** A class's hull: its own, or the Packet's for anything unknown. */
export const hullFor = (classId: string): readonly HullSphere[] => HULLS[classId] ?? HULL;

const reachCache = new WeakMap<readonly HullSphere[], number>();
/** How far her hull reaches from her origin, m: the bounding sphere for a first cull. */
export function hullReach(hull: readonly HullSphere[]): number {
  let r = reachCache.get(hull);
  if (r === undefined) {
    r = 0;
    for (const s of hull) r = Math.max(r, Math.hypot(s.at.x, s.at.y, s.at.z) + s.r);
    reachCache.set(hull, r);
  }
  return r;
}

const riderCache = new Map<string, readonly HullSphere[]>();
/**
 * A host's hull with the ships on her cradles as part of it: each rider's
 * spheres moved into the host's axes on her slot. Cached by what rides where.
 */
export function hullWithRiders(hostCls: string, riders: readonly { cls: string; slot: CradleSlot; port: Vec3 }[]): readonly HullSphere[] {
  const host = hullFor(hostCls);
  if (!riders.length) return host;
  const key = `${hostCls}|${riders.map((r) => `${r.cls}@${r.slot.pos.x},${r.slot.pos.z}`).join('|')}`;
  let h = riderCache.get(key);
  if (h) return h;
  const out: HullSphere[] = [...host];
  for (const r of riders) {
    const o = slotOrigin(r.slot, r.port);
    for (const s of hullFor(r.cls)) {
      const p = qrotate(r.slot.q, s.at, vec3());
      out.push({ at: vec3(o.x + p.x, o.y + p.y, o.z + p.z), r: s.r });
    }
  }
  riderCache.set(key, (h = out));
  return h;
}
