// IAU rotation elements for Sol's bodies (src/sim/orient.ts uses them), kept
// apart from sol.ts so minor.ts can use them too.
import { iauAngles, type IauRotation } from './orient';
import type { BodyDef } from './sol';
import type { Vec3 } from './kepler';

const D = Math.PI / 180;

/** As sol.ts poleFromRaDec: a J2000 pole (RA, Dec, deg) as the game's tilt and node (deg) and a unit vector. */
function pole(raDeg: number, decDeg: number): { tilt: number; node: number; pole: Vec3 } {
  const eps = 23.4392911 * D, a = raDeg * D, d = decDeg * D;
  const x = Math.cos(d) * Math.cos(a), y = Math.cos(d) * Math.sin(a), z = Math.sin(d);
  const p = { x, y: Math.cos(eps) * y + Math.sin(eps) * z, z: -Math.sin(eps) * y + Math.cos(eps) * z };
  return { tilt: Math.acos(p.z) / D, node: ((Math.atan2(p.x, -p.y) / D) + 360) % 360, pole: p };
}

/**
 * IAU rotation elements (src/sim/orient.ts). CHECK all against Archinal et
 * al. (2018), "Report of the IAU Working Group on Cartographic Coordinates
 * and Rotational Elements: 2015", Celest. Mech. Dyn. Astr. 130:22, Tables 1-2
 * (Mars: the simpler 2009 model, Archinal et al. 2011; the 2015 one adds
 * terms of hundredths of a degree). Small periodic terms under 0.01 deg
 * (Mercury's libration, Jupiter's Ja-Je) are left out.
 */
const E = (a0: number, a1: number): [number, number] => [a0, a1];
export const IAU: Record<string, IauRotation> = {
  sun: { ra: [286.13, 0], dec: [63.87, 0], w: [84.176, 14.1844] },
  mercury: { ra: [281.0103, -0.0328], dec: [61.4155, -0.0049], w: [329.5988, 6.1385108] },
  venus: { ra: [272.76, 0], dec: [67.16, 0], w: [160.2, -1.4813688] },
  mars: { ra: [317.68143, -0.1061], dec: [52.8865, -0.0609], w: [176.63, 350.89198226] },
  jupiter: { ra: [268.056595, -0.006499], dec: [64.495303, 0.002413], w: [284.95, 870.536] },
  saturn: { ra: [40.589, -0.036], dec: [83.537, -0.004], w: [38.9, 810.7939024] },
  uranus: { ra: [257.311, 0], dec: [-15.175, 0], w: [203.81, -501.1600928] },
  neptune: {
    ra: [299.36, 0], dec: [43.46, 0], w: [249.978, 541.1397757],
    terms: [{ arg: E(357.85, 52.316), ra: 0.7, dec: -0.51, w: -0.48 }],
  },
  // The Moon: approximates the mean Earth / polar axis frame of the lunar maps to about 150 m (Archinal et al.); the
  // E-terms are its physical librations and the nodding of its pole with the 18.6-year cycle. d in days.
  moon: {
    ra: [269.9949, 0.0031], dec: [66.5392, 0.013], w: [38.3213, 13.17635815, -1.4e-12],
    terms: [
      { arg: E(125.045, -0.0529921), days: true, ra: -3.8787, dec: 1.5419, w: 3.561 },
      { arg: E(250.089, -0.1059842), days: true, ra: -0.1204, dec: 0.0239, w: 0.1208 },
      { arg: E(260.008, 13.0120009), days: true, ra: 0.07, dec: -0.0278, w: -0.0642 },
      { arg: E(176.625, 13.3407154), days: true, ra: -0.0172, dec: 0.0068, w: 0.0158 },
      { arg: E(357.529, 0.9856003), days: true, w: 0.0252 },
      { arg: E(311.589, 26.4057084), days: true, ra: 0.0072, dec: -0.0029, w: -0.0066 },
      { arg: E(134.963, 13.064993), days: true, dec: 0.0009, w: -0.0047 },
      { arg: E(276.617, 0.3287146), days: true, w: -0.0046 },
      { arg: E(34.226, 1.7484877), days: true, w: 0.0028 },
      { arg: E(15.134, -0.1589763), days: true, ra: -0.0052, dec: 0.0008, w: 0.0052 },
      { arg: E(119.743, 0.0036096), days: true, w: 0.004 },
      { arg: E(239.961, 0.1643573), days: true, w: 0.0019 },
      { arg: E(25.053, 12.9590088), days: true, ra: 0.0043, dec: -0.0009, w: -0.0044 },
    ],
  },
  ceres: { ra: [291.418, 0], dec: [66.764, 0], w: [170.65, 952.1532] },
  vesta: { ra: [309.031, 0], dec: [42.235, 0], w: [285.39, 1617.3329428] },
  pluto: { ra: [132.993, 0], dec: [-6.163, 0], w: [302.695, 56.3625225] },
};

/** A body's rotation fields from its IAU model: the model, and tilt, node and day at J2000 for code that wants a fixed pole. */
export function iauFields(r: IauRotation): Pick<BodyDef, 'rotation' | 'tilt' | 'node' | 'dayHours' | 'spin0'> {
  // The model at game time 0 (12:00 UTC, 64.184 s of TT after J2000.0, where the fixed-pole path counts from),
  // periodic terms and all; spin0 is the angle orient.ts fixedPoleAxes needs to put the prime meridian there.
  const m = iauAngles(r, 0);
  const p = pole(m.ra / D, m.dec / D);
  const a = m.ra + Math.PI / 2, eps = 23.4392911 * D;
  const toEcl = (x: number, y: number, z: number) => ({ x, y: Math.cos(eps) * y + Math.sin(eps) * z, z: -Math.sin(eps) * y + Math.cos(eps) * z });
  const q = toEcl(Math.cos(a), Math.sin(a), 0), z = p.pole;
  const zq = { x: z.y * q.z - z.z * q.y, y: z.z * q.x - z.x * q.z, z: z.x * q.y - z.y * q.x };
  const W = m.W, x = { x: q.x * Math.cos(W) + zq.x * Math.sin(W), y: q.y * Math.cos(W) + zq.y * Math.sin(W), z: q.z * Math.cos(W) + zq.z * Math.sin(W) };
  const n = p.node * D, t = p.tilt * D;
  const spin0 = Math.atan2(x.x * -Math.sin(n) * Math.cos(t) + x.y * Math.cos(n) * Math.cos(t) + x.z * Math.sin(t), x.x * Math.cos(n) + x.y * Math.sin(n)) / D;
  return { rotation: r, tilt: p.tilt, node: p.node, dayHours: (360 / r.w[1]) * 24, spin0: (spin0 + 360) % 360 };
}

