// The smack (docs/oceans.md 5): a 32 m crewed research submarine for the
// oceans under the ice, after the well smack (a fishing smack with a flooded
// well amidships). Her figures are worked out from her parts here: what each
// weighs, what it displaces and where it sits, so that her mass, her
// displacement, her centres of gravity and buoyancy and her inertia all
// follow. Stage O2: figures and the crush only (the class, yard, keys and
// drawing come in O4 and O6). Body axes: x forward, y to port, z up; metres
// from her centre of gravity once worked out.
import { BAR } from './ocean';

/** Her pressure hulls: titanium spheres 4.6 m inside, 104 mm thick (docs/oceans.md 5.2). */
export const SPHERE = { rIn: 2.3, wall: 0.104, sigma: 830e6, rhoTi: 4500 };

/** A sphere's collapse pressure by membrane stress at yield, Pa: 2 sigma t / r (mid-wall radius). */
export const sphereCollapse = (rIn = SPHERE.rIn, wall = SPHERE.wall, sigma = SPHERE.sigma): number => (2 * sigma * wall) / (rIn + wall / 2);

const sphereMass = (): number => (4 / 3) * Math.PI * ((SPHERE.rIn + SPHERE.wall) ** 3 - SPHERE.rIn ** 3) * SPHERE.rhoTi;
const sphereVol = (): number => (4 / 3) * Math.PI * (SPHERE.rIn + SPHERE.wall) ** 3;

/** One part: mass kg, volume displaced m^3, where its centre is (x forward, z up, m from her midships axis). */
export interface SmackPart {
  name: string;
  kg: number;
  m3: number;
  x: number;
  z: number;
}

/** Sea water she is designed and trimmed for, kg/m^3 (salty, at a few hundred bar). */
export const DESIGN_RHO = 1035;
/** Lead for the keel, kg/m^3. */
const RHO_LEAD = 11340;
/** Syntactic foam rated for her depth, kg/m^3 (CHECK: 0.55-0.65 t/m^3 for about 1,000 bar). */
export const RHO_FOAM = 600;

/**
 * Her parts (CHECK: masses estimated). Three spheres and the lock end to end
 * along her axis; her hard ballast tanks (27 m^3, paired low along her sides)
 * count as displacement whatever is in them, and the water in them is
 * `ballast`. Foam fills the upper fairing; a lead keel low down makes her
 * neutral with the tanks half full in DESIGN_RHO water (smackFigures).
 */
export const SMACK_PARTS: SmackPart[] = [
  { name: 'crew sphere (five viewports, controls, berths)', kg: sphereMass() + 9e3, m3: sphereVol(), x: 9.6, z: 0 },
  { name: 'machinery sphere (caloric turbine, 2 MW, pumps)', kg: sphereMass() + 28e3, m3: sphereVol(), x: 4.8, z: 0 },
  { name: 'laboratory sphere', kg: sphereMass() + 10e3, m3: sphereVol(), x: 0, z: 0 },
  { name: 'lock cylinder (4.8 m by 4 m)', kg: 52e3, m3: 72, x: -4.8, z: 0 },
  { name: 'docking skirt', kg: 6e3, m3: 0.8, x: -4.8, z: 3.1 },
  { name: 'pump-jet, shaft and motor', kg: 12e3, m3: 2, x: -14.2, z: 0 },
  { name: 'tunnel and vertical thrusters', kg: 6e3, m3: 1, x: 0, z: -1.2 },
  { name: 'planes, rudders, fin and mast', kg: 5e3, m3: 1.8, x: -9, z: 0.8 },
  { name: 'hard ballast tanks', kg: 16e3, m3: 27, x: 0, z: -2.3 },
  { name: 'drop weights', kg: 4e3, m3: 0.51, x: 0, z: -3 },
  { name: 'manipulators and sample skid', kg: 5e3, m3: 1, x: 13.5, z: -2.2 },
  { name: 'crew of 4 and 30 days of stores', kg: 3e3, m3: 0, x: 6, z: 0 },
  { name: 'frame and fairing skin', kg: 16e3, m3: 10, x: 0, z: 0.4 },
  { name: 'syntactic foam (upper fairing)', kg: 60 * RHO_FOAM, m3: 60, x: 1, z: 2.2 },
];

/** The smack's controls and fittings (docs/oceans.md 5.2, 5.3). */
export const SMACK = {
  length: 32,
  beam: 6.4,
  /** Hard ballast tanks, kg of water; pump flow, m^3/s; pump power, W (pumping out against the sea). */
  ballastCap: 27e3,
  pumpFlow: 0.1,
  pumpPower: 1e6,
  /** Drop weights, kg. */
  drop: 4e3,
  /** Pump-jet thrust ahead and astern, N (126 kN is her drag at 8 m/s). */
  thrustAhead: 130e3,
  thrustAstern: 65e3,
  /** Tunnel thrusters (lateral), two at each end, 25 kN each; vertical thrusters, one at each end; x of each end, m. */
  tunnel: 25e3,
  vertical: 25e3,
  tunnelX: 11,
  /** Drag coefficients and areas: along (frontal, pi 3.2^2), across and vertical (her side). */
  cdAxial: 0.12,
  areaAxial: 32.2,
  cdCross: 0.8,
  areaSide: 175,
  /** Added mass as shares of what she displaces: along, across, vertical; and in pitch and yaw (of md L^2 / 12), roll. */
  addAxial: 0.1,
  addCross: 0.9,
  addRot: 0.75,
  addRoll: 0.05,
  /**
   * The Munk moment (an ideal fluid's turning of a slender body away from the
   * flow) at this share, net of the hull's own viscous lift aft (CHECK; real
   * submarines are near neutral in yaw); the fins make her stable.
   */
  munk: 0.3,
  /** Control surfaces: x (m), area (m^2 total), lift slope (/rad), stall (rad), deflection (rad). */
  fins: { bowX: 10, bowArea: 3, sternX: -13.5, sternArea: 6, rudderArea: 6, clAlpha: 3.2, stall: 0.35, max: 0.44 },
  /** Hull compressibility, /Pa: titanium spheres and foam shrink less than water does (CHECK), so she grows lighter as she goes deeper. */
  betaHull: 2.2e-10,
  /** Rating: working and collapse, bar (docs/oceans.md 5.2). */
  workingBar: 500,
  collapseBar: 700,
  /** Hull lost per second at the collapse pressure (giant.ts CRUSH.rate). */
  crushRate: 0.02,
};

export interface SmackFigures {
  /** Dry mass without ballast water (lead keel included), kg; keel, kg, and where along her it sits (m); ballast for neutral in DESIGN_RHO water, kg. */
  dryKg: number;
  keelKg: number;
  keelX: number;
  ballastDesign: number;
  /** Volume displaced at 1 bar, m^3. */
  V0: number;
  /** Centre of gravity (with half ballast) and of buoyancy, along x and up z, m from the midships axis. */
  cgX: number;
  cgZ: number;
  cbX: number;
  cbZ: number;
  /** cbZ - cgZ, m: her righting arm. */
  BG: number;
  /** Moments of inertia (dry plus design ballast), kg m^2: roll, pitch, yaw. */
  Ixx: number;
  Iyy: number;
  Izz: number;
}

let figs: SmackFigures | null = null;

/** Her figures from her parts. */
export function smackFigures(): SmackFigures {
  if (figs) return figs;
  const ballast = SMACK.ballastCap / 2;
  const kg = SMACK_PARTS.reduce((a, p) => a + p.kg, 0) + ballast;
  const m3 = SMACK_PARTS.reduce((a, p) => a + p.m3, 0);
  // A lead keel makes her neutral with half-full tanks: keel = rho (V + keel / rho_lead) - mass.
  const keelKg = (DESIGN_RHO * m3 - kg) / (1 - DESIGN_RHO / RHO_LEAD);
  const keel: SmackPart = { name: 'lead keel', kg: keelKg, m3: keelKg / RHO_LEAD, x: 0, z: -3.1 };
  const tanks = SMACK_PARTS.find((p) => p.name === 'hard ballast tanks')!;
  const all = [...SMACK_PARTS, keel, { name: 'ballast water', kg: ballast, m3: 0, x: tanks.x, z: tanks.z }];
  // The keel slides along her until her centre of gravity is under her centre of buoyancy (she floats level).
  for (let k = 0; k < 4; k++) {
    const Mk = all.reduce((a, p) => a + p.kg, 0), Vk = all.reduce((a, p) => a + p.m3, 0);
    const cb = all.reduce((a, p) => a + p.m3 * p.x, 0) / Vk;
    const rest = all.reduce((a, p) => a + (p === keel ? 0 : p.kg * p.x), 0);
    keel.x = (cb * Mk - rest) / keel.kg;
  }
  const M = all.reduce((a, p) => a + p.kg, 0), V = all.reduce((a, p) => a + p.m3, 0);
  const cgX = all.reduce((a, p) => a + p.kg * p.x, 0) / M, cgZ = all.reduce((a, p) => a + p.kg * p.z, 0) / M;
  const cbX = all.reduce((a, p) => a + p.m3 * p.x, 0) / V, cbZ = all.reduce((a, p) => a + p.m3 * p.z, 0) / V;
  // Inertia: point masses about the CG plus each part's own spread (about 1.8 m across her section, a third of her length along for the fairing).
  let Ixx = 0, Iyy = 0, Izz = 0;
  for (const p of all) {
    const dx = p.x - cgX, dz = p.z - cgZ, own = p.kg * 1.8 ** 2;
    Ixx += p.kg * dz * dz + own;
    Iyy += p.kg * (dx * dx + dz * dz) + own;
    Izz += p.kg * dx * dx + own;
  }
  figs = { dryKg: M - ballast, keelKg, keelX: keel.x, ballastDesign: ballast, V0: V, cgX, cgZ, cbX, cbZ, BG: cbZ - cgZ, Ixx, Iyy, Izz };
  return figs;
}

// ---------------------------------------------------------------- the crush

export interface WaterCrush {
  /** Outside pressure, Pa; share of her working rating (the gauge's %); over the working rating towards collapse, 0..1. */
  p: number;
  rating: number;
  over: number;
  /** Over 90% of the working rating: the creaks and the warning. */
  warn: boolean;
  /** At the collapse rating: lost. */
  crushed: boolean;
}

/** The crush at outside pressure p (Pa): warning past 90% of working, damage growing from working to collapse, lost at collapse. */
export function waterCrush(p: number, workingBar = SMACK.workingBar, collapseBar = SMACK.collapseBar): WaterCrush {
  const w = workingBar * BAR, c = collapseBar * BAR;
  return { p, rating: p / w, over: Math.max(0, Math.min(1, (p - w) / (c - w))), warn: p > 0.9 * w, crushed: p >= c };
}

/** Hull lost to the crush over dt s (the deeper past her working rating, the faster). */
export const waterCrushDamage = (c: WaterCrush, dt: number): number => (c.over > 0 ? SMACK.crushRate * c.over * c.over * dt : 0);
