// Asteroid tugs: small asteroids ("boulders") that one ship can actually move,
// and the rules for catching, despinning, towing and delivering one.
//
// Everything here is pure and deterministic: no DOM, no clocks, no hidden
// state apart from BoulderField's position cache, which never changes an answer.
// SI units throughout (metres, seconds, kilograms, radians) except where a name
// says tonnes. Frame: heliocentric ecliptic J2000, as in sol.ts.
//
// What is estimated rather than flown is labelled so. In particular
// planDelivery is a two-impulse (Lambert) estimate with a low-thrust penalty,
// not a trajectory optimiser.
import {
  apoapsis, periapsis, stateAt, timeAtRadius, vec3, type Elements, type Vec3,
} from './kepler';
import { lambert } from './lambert';
import { qFromAxes, qmul, qrotate, type Quat } from './quat';
import type { BodyDef } from './sol';

const AU = 1.495978707e11;
const DAY = 86400;
const YEAR = 365.25 * DAY;
const D2R = Math.PI / 180;
const TAU = 2 * Math.PI;
/** Newton's G, m^3 kg^-1 s^-2. */
const G = 6.674e-11;
/** The Sun's GM, as in sol.ts. Boulders are massless as far as their own orbits go. */
export const SUN_MU = 1.32712440018e20;

// ===================================================================== maths
const sub = (a: Vec3, b: Vec3): Vec3 => vec3(a.x - b.x, a.y - b.y, a.z - b.z);
const add = (a: Vec3, b: Vec3): Vec3 => vec3(a.x + b.x, a.y + b.y, a.z + b.z);
const scale = (a: Vec3, k: number): Vec3 => vec3(a.x * k, a.y * k, a.z * k);
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: Vec3, b: Vec3): Vec3 => vec3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z);
const unit = (a: Vec3): Vec3 => scale(a, 1 / (len(a) || 1));
const conj = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];
const qAxis = (ax: Vec3, angle: number): Quat => {
  const s = Math.sin(angle / 2);
  return [ax.x * s, ax.y * s, ax.z * s, Math.cos(angle / 2)];
};

/** The attitude that turns +z onto `n` (any roll). */
function qZTo(n: Vec3): Quat {
  const z = unit(n);
  const ref = Math.abs(z.z) < 0.9 ? vec3(0, 0, 1) : vec3(1, 0, 0);
  const x = unit(cross(ref, z));
  const y = cross(z, x);
  return qFromAxes(x, y, z);
}

/** Small fast seeded generator (mulberry32). */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** Mix a field seed and an index into an independent seed for one boulder. */
const mix = (seed: number, i: number) => {
  let h = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(i + 1, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 13), 0x27d4eb2f);
  return (h ^ (h >>> 16)) >>> 0;
};
/** Standard normal from two uniforms. */
const gauss = (r: () => number) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(TAU * r());
const pick = <T extends string>(r: () => number, table: [T, number][]): T => {
  let u = r() * table.reduce((s, [, w]) => s + w, 0);
  for (const [k, w] of table) if ((u -= w) <= 0) return k;
  return table[table.length - 1][0];
};

// ================================================================= boulders
/** Composition class. C: carbonaceous, volatile-rich. S: stony. M: metallic. */
export type BoulderType = 'C' | 'S' | 'M';
/**
 * Orbit family. aten: a < 1 AU, crossing Earth's orbit from inside. apollo:
 * a > 1 AU, crossing from outside. amor: approaching but not crossing (perihelion
 * 1.017 to 1.3 AU). arjuna: Earth-like orbits (a ~ 1 AU, nearly circular, nearly
 * in the ecliptic), the cheapest of all to bring home. belt: main belt.
 */
export type OrbitClass = 'aten' | 'apollo' | 'amor' | 'arjuna' | 'belt';

/** What a boulder is made of, in tonnes, by the economy's generic resource classes. */
export interface Resources {
  /** Water and other volatiles (CO2, ammonia, organics). Also tug propellant. */
  volatiles: number;
  /** Rock: silicates and oxides (slag, shielding, glass, oxygen). */
  silicates: number;
  /** Iron-nickel metal. */
  ironNickel: number;
  /** Platinum-group metals (Pt, Pd, Ir, Os, Rh, Ru), plus gold: tonnes, usually fractions of a kilogram. */
  platinumGroup: number;
}

/**
 * How a boulder turns. Modelled as a torque-free symmetric top about its short
 * axis, which is exact for a principal-axis spinner and a fair likeness of a
 * tumbler:
 *   attitude(t) = qL * Rz(psi0 + precession t) * Rx(nutation) * Rz(phi0 + bodyRate t)
 * where qL turns +z onto the angular-momentum axis. A principal-axis spinner
 * has nutation 0, so it simply turns about `axis` once per `period`.
 */
export interface Spin {
  /** Period of the dominant rotation (the precession, for a tumbler), s. */
  period: number;
  /** Angular momentum direction, unit, system axes. Fixed in space. */
  axis: Vec3;
  /** Non-principal-axis rotation: the spin axis wanders through the body. */
  tumbling: boolean;
  /** Angle between the body's short axis and `axis`, rad (0 unless tumbling). */
  nutation: number;
  /** Rate the short axis circles `axis`, rad/s (2 pi / period). */
  precession: number;
  /** Rate the body turns about its own short axis on top of that, rad/s (0 unless tumbling). */
  bodyRate: number;
  psi0: number;
  phi0: number;
}

export interface Boulder {
  /** Stable id: the same seed and index always give the same boulder. */
  id: string;
  name: string;
  orbit: OrbitClass;
  type: BoulderType;
  /** Diameter of the sphere of the same volume, m. */
  diameter: number;
  /** Semi-axes, m: x long, y middle, z short. The body's own axes. */
  axes: Vec3;
  /** Bulk density, kg/m^3. */
  density: number;
  /** kg */
  mass: number;
  /** Heliocentric elements about the Sun (mu = SUN_MU), same format as BodyDef.elements. */
  elements: Elements;
  spin: Spin;
  /** Tonnes of each resource class in the whole boulder. */
  resources: Resources;
}

/** Bulk density by type, kg/m^3: mean and spread. Small bodies are monoliths or tight rubble, so near meteorite densities less some porosity. */
export const DENSITY: Record<BoulderType, [number, number]> = {
  C: [1700, 250], // CI/CM chondrites 1.6 to 2.3 g/cm3 grain, plus porosity
  S: [2750, 200], // ordinary chondrites ~3.3 grain, 10-20 % porosity
  M: [5000, 500], // iron-nickel 7.8 grain; metal-rich rubble and stony-iron mixtures
};

/**
 * Mass fractions by type: volatiles, silicates, iron-nickel, platinum group.
 * C after CM/CI chondrites (8-20 % bound water plus carbon compounds), S after
 * H/L ordinary chondrites (8-20 % free metal), M after iron meteorites
 * (platinum group some 10-40 g per tonne). Each boulder varies by up to +-30 %.
 */
export const COMPOSITION: Record<BoulderType, [number, number, number, number]> = {
  C: [0.15, 0.73, 0.12, 2e-6],
  S: [0.005, 0.84, 0.155, 4e-6],
  M: [0.001, 0.12, 0.879, 25e-6],
};

/** Colour for drawing, by type (dark carbonaceous, tan stony, grey metal). */
export const BOULDER_COLOR: Record<BoulderType, number> = { C: 0x3d3a37, S: 0x8a7b68, M: 0x8e8c89 };

/** Smallest and largest boulders generated, m. */
export const SIZE_RANGE: [number, number] = [3, 60];
/** Cumulative size distribution N(>D) ~ D^-SIZE_SLOPE (small near-Earth objects: about 2.5 to 2.8). */
export const SIZE_SLOPE = 2.7;

export interface BoulderInit {
  id: string;
  name?: string;
  orbit?: OrbitClass;
  type: BoulderType;
  diameter: number;
  /** Axis ratios b/a and c/b; default 0.8 and 0.8. */
  ratios?: [number, number];
  /** Default: the type's mean density. */
  density?: number;
  elements: Elements;
  /** Rotation period, s. Default 30 minutes. */
  period?: number;
  /** Default: ecliptic north. */
  axis?: Vec3;
  /** Default false. */
  tumbling?: boolean;
  /** For a tumbler, rad. Default 0.6. */
  nutation?: number;
  /** Multipliers on the type's resource fractions (renormalised). Default all 1. */
  richness?: [number, number, number, number];
}

/** Moments of inertia of a homogeneous ellipsoid about its own x, y, z axes, kg m^2. */
export function ellipsoidInertia(mass: number, axes: Vec3): Vec3 {
  const { x: a, y: b, z: c } = axes;
  return vec3((mass * (b * b + c * c)) / 5, (mass * (a * a + c * c)) / 5, (mass * (a * a + b * b)) / 5);
}

/** Build one boulder from explicit properties. Mass from size and density, spin from period. */
export function makeBoulder(o: BoulderInit): Boulder {
  const [q1, q2] = o.ratios ?? [0.8, 0.8];
  const R = o.diameter / 2;
  const a = R / Math.cbrt(q1 * q1 * q2);
  const axes = vec3(a, a * q1, a * q1 * q2);
  const density = o.density ?? DENSITY[o.type][0];
  const mass = density * (4 / 3) * Math.PI * R * R * R;
  const period = o.period ?? 1800;
  const w = TAU / period;
  const tumbling = !!o.tumbling;
  const nutation = tumbling ? (o.nutation ?? 0.6) : 0;
  const I = ellipsoidInertia(mass, axes);
  const Iperp = (I.x + I.y) / 2;
  // Symmetric top: the body turns about its short axis at (I_perp - I3)/I3 * precession * cos(nutation) (negative for an oblate body).
  const bodyRate = tumbling ? (w * Math.cos(nutation) * (Iperp - I.z)) / I.z : 0;
  let t = 2166136261;
  for (let k = 0; k < o.id.length; k++) t = Math.imul(t ^ o.id.charCodeAt(k), 16777619) >>> 0;
  const frac = COMPOSITION[o.type].map((f, k) => f * (o.richness?.[k] ?? 1));
  const sum = frac.reduce((s, f) => s + f, 0);
  const tonnes = mass / 1000;
  return {
    id: o.id,
    name: o.name ?? o.id,
    orbit: o.orbit ?? 'apollo',
    type: o.type,
    diameter: o.diameter,
    axes,
    density,
    mass,
    elements: { ...o.elements },
    spin: {
      period, axis: unit(o.axis ?? vec3(0, 0, 1)), tumbling, nutation,
      precession: w, bodyRate, psi0: (t % 6283) / 1000, phi0: ((t >>> 8) % 6283) / 1000,
    },
    resources: {
      volatiles: (tonnes * frac[0]) / sum,
      silicates: (tonnes * frac[1]) / sum,
      ironNickel: (tonnes * frac[2]) / sum,
      platinumGroup: (tonnes * frac[3]) / sum,
    },
  };
}

/** Composition mix by orbit: near-Earth (debiased-ish) and three zones of the belt. */
function typeFor(r: () => number, orbit: OrbitClass, a: number): BoulderType {
  if (orbit !== 'belt') return pick(r, [['C', 35], ['S', 55], ['M', 10]]);
  if (a < 2.5 * AU) return pick(r, [['C', 30], ['S', 60], ['M', 10]]);
  if (a < 2.82 * AU) return pick(r, [['C', 45], ['S', 45], ['M', 10]]);
  return pick(r, [['C', 70], ['S', 20], ['M', 10]]);
}

function orbitFor(r: () => number, orbit: OrbitClass): Elements {
  const inc = (sd: number, max: number) => Math.min(max, Math.abs(gauss(r)) * sd) * D2R;
  let aAU: number, e: number, i: number;
  switch (orbit) {
    case 'arjuna':
      aAU = 0.96 + 0.08 * r(); e = 0.01 + 0.09 * r(); i = inc(2, 6); break;
    case 'aten': {
      aAU = 0.7 + 0.3 * r();
      const eMin = Math.max(0, 0.983 / aAU - 1); // aphelion beyond Earth's perihelion
      e = eMin + (0.55 - eMin) * r() ** 1.5 + 0.01; i = inc(10, 40); break;
    }
    case 'apollo': {
      aAU = 1.0 + 1.6 * r() ** 1.6;
      const eMin = 1 - 1.017 / aAU; // perihelion inside Earth's aphelion
      e = eMin + (Math.min(0.85, eMin + 0.5) - eMin) * r() + 0.005; i = inc(10, 40); break;
    }
    case 'amor': {
      aAU = 1.15 + 1.5 * r() ** 1.4;
      const q = 1.017 + 0.283 * r(); // perihelion 1.017 to 1.3 AU
      e = Math.max(0.01, 1 - q / aAU); i = inc(9, 35); break;
    }
    default:
      aAU = 2.1 + 1.2 * r(); e = Math.min(0.35, Math.abs(0.14 + 0.07 * gauss(r))); i = inc(7, 30);
  }
  return { a: aAU * AU, e, i, lan: TAU * r(), argp: TAU * r(), M0: TAU * r(), epoch: 0 };
}

/**
 * A deterministic population of boulders. Each one depends only on (seed, index),
 * so asking for more never changes the ones already made. Roughly two thirds are
 * near-Earth (aten/apollo/amor/arjuna), one third main belt; sizes follow a
 * steep power law between 3 and 60 m; spins are fast (minutes to hours), and
 * the slow ones are often tumbling, as observed.
 */
export function generateBoulders(seed = 1, count = 4000): Boulder[] {
  const out: Boulder[] = [];
  const [d0, d1] = SIZE_RANGE;
  const k = 1 - (d0 / d1) ** SIZE_SLOPE;
  for (let n = 0; n < count; n++) {
    const r = rng(mix(seed, n));
    const orbit = pick<OrbitClass>(r, [['apollo', 34], ['amor', 20], ['aten', 5], ['arjuna', 8], ['belt', 33]]);
    const elements = orbitFor(r, orbit);
    const type = typeFor(r, orbit, elements.a);
    const diameter = d0 * (1 - r() * k) ** (-1 / SIZE_SLOPE);
    // Rotation: log-normal round 20 minutes; small fast rotators are common (they are monoliths).
    let period = 1200 * 10 ** (0.55 * gauss(r));
    period = Math.min(30 * 3600, Math.max(30, period));
    const tumbling = r() < (period > 4 * 3600 ? 0.45 : period > 3600 ? 0.15 : 0.04);
    const z = 2 * r() - 1, az = TAU * r(), s = Math.sqrt(1 - z * z);
    const [dm, ds] = DENSITY[type];
    out.push(makeBoulder({
      id: `b${seed}-${n}`,
      name: `B-${String(n).padStart(4, '0')}`,
      orbit, type, diameter, elements, period, tumbling,
      ratios: [0.65 + 0.3 * r(), 0.65 + 0.3 * r()],
      density: dm + ds * Math.max(-2, Math.min(2, gauss(r))),
      axis: vec3(s * Math.cos(az), s * Math.sin(az), z),
      nutation: 0.3 + 0.9 * r(),
      richness: [0.7 + 0.6 * r(), 0.85 + 0.3 * r(), 0.7 + 0.6 * r(), 0.5 + r()],
    }));
  }
  return out;
}

/** A BodyDef for a boulder, so it can be added to a System or drawn like any other body. It has no sphere of influence. */
export function boulderDef(b: Boulder): BodyDef {
  return {
    id: b.id, name: b.name, kind: 'asteroid', parent: 'sun',
    mu: G * b.mass, radius: b.diameter / 2, color: BOULDER_COLOR[b.type],
    elements: { ...b.elements }, dayHours: b.spin.period / 3600,
  };
}

/** Heliocentric position (and velocity) at time t. */
export function boulderState(b: Boulder, t: number, pos: Vec3, vel?: Vec3): void {
  stateAt(b.elements, SUN_MU, t, pos, vel);
}

/** The boulder's attitude at time t: turns its own axes (x long, z short) into system axes. */
export function boulderAttitude(b: Boulder, t: number): Quat {
  const s = b.spin;
  const qL = qZTo(s.axis);
  const qPsi = qAxis(vec3(0, 0, 1), s.psi0 + s.precession * t);
  const qNut = qAxis(vec3(1, 0, 0), s.nutation);
  const qPhi = qAxis(vec3(0, 0, 1), s.phi0 + s.bodyRate * t);
  return qmul(qmul(qmul(qL, qPsi), qNut), qPhi);
}

/** The boulder's angular velocity at time t, system axes, rad/s. Constant unless tumbling. */
export function boulderOmega(b: Boulder, t: number, out = vec3()): Vec3 {
  const s = b.spin;
  if (!s.tumbling) return Object.assign(out, scale(s.axis, s.precession));
  const zb = qrotate(boulderAttitude(b, t), vec3(0, 0, 1), vec3());
  out.x = s.precession * s.axis.x + s.bodyRate * zb.x;
  out.y = s.precession * s.axis.y + s.bodyRate * zb.y;
  out.z = s.precession * s.axis.z + s.bodyRate * zb.z;
  return out;
}

/** Spin angular momentum, N m s (|I w|, using the body's real inertia at time t). */
export function boulderAngularMomentum(b: Boulder, t = 0): number {
  const I = ellipsoidInertia(b.mass, b.axes);
  const q = boulderAttitude(b, t);
  const wb = qrotate(conj(q), boulderOmega(b, t), vec3());
  return Math.hypot(I.x * wb.x, I.y * wb.y, I.z * wb.z);
}

export interface NearBoulder {
  boulder: Boulder;
  /** Heliocentric position and velocity at the time asked. */
  pos: Vec3;
  vel: Vec3;
  distance: number;
}

/**
 * The population, indexed for "what is near here?". A query does a cheap
 * filter on every boulder first (is the point within the band of radii and
 * heights its orbit ever reaches?), then a cached-position filter (where it
 * was at the last snapshot, plus the furthest it can have moved since), and
 * only places exactly the few that survive. The snapshot is refreshed when it
 * gets too stale to prune well, so per-frame queries cost microseconds.
 */
export class BoulderField {
  readonly boulders: readonly Boulder[];
  private readonly byId = new Map<string, Boulder>();
  private readonly qMin: Float64Array;
  private readonly qMax: Float64Array;
  private readonly zMax: Float64Array;
  private readonly vMax: Float64Array;
  private snapT = NaN;
  private readonly snap: Float64Array;

  constructor(boulders: readonly Boulder[]) {
    this.boulders = boulders;
    const n = boulders.length;
    this.qMin = new Float64Array(n);
    this.qMax = new Float64Array(n);
    this.zMax = new Float64Array(n);
    this.vMax = new Float64Array(n);
    this.snap = new Float64Array(n * 3);
    boulders.forEach((b, k) => {
      this.byId.set(b.id, b);
      const el = b.elements;
      this.qMin[k] = periapsis(el);
      this.qMax[k] = apoapsis(el);
      this.zMax[k] = this.qMax[k] * Math.sin(el.i);
      this.vMax[k] = Math.sqrt((SUN_MU * (1 + el.e)) / this.qMin[k]); // speed at perihelion
    });
  }

  get(id: string): Boulder | undefined {
    return this.byId.get(id);
  }

  /** Every boulder within `radius` of heliocentric `pos` at time t, nearest first. */
  near(pos: Vec3, t: number, radius: number): NearBoulder[] {
    const n = this.boulders.length;
    const r = len(pos);
    const age = Math.abs(t - this.snapT);
    // Refresh the snapshot when boulders could have moved more than ~0.02 AU since it was taken.
    if (!(age * 40e3 < 0.02 * AU)) this.snapshot(t);
    const dt = Math.abs(t - this.snapT);
    const out: NearBoulder[] = [];
    const p = vec3();
    for (let k = 0; k < n; k++) {
      if (r < this.qMin[k] - radius || r > this.qMax[k] + radius) continue;
      if (Math.abs(pos.z) > this.zMax[k] + radius) continue;
      const slack = radius + this.vMax[k] * dt;
      const dx = this.snap[3 * k] - pos.x, dy = this.snap[3 * k + 1] - pos.y, dz = this.snap[3 * k + 2] - pos.z;
      if (dx * dx + dy * dy + dz * dz > slack * slack) continue;
      const b = this.boulders[k];
      const v = vec3();
      boulderState(b, t, p, v);
      const d = Math.hypot(p.x - pos.x, p.y - pos.y, p.z - pos.z);
      if (d <= radius) out.push({ boulder: b, pos: { ...p }, vel: v, distance: d });
    }
    return out.sort((a, b) => a.distance - b.distance);
  }

  private snapshot(t: number): void {
    const p = vec3();
    this.boulders.forEach((b, k) => {
      boulderState(b, t, p);
      this.snap[3 * k] = p.x;
      this.snap[3 * k + 1] = p.y;
      this.snap[3 * k + 2] = p.z;
    });
    this.snapT = t;
  }
}

// ====================================================================== tug
/**
 * Where things are on the tug, metres, ship axes (x forward, y port, z up),
 * from the model's origin. The 3D model (render/ships/tug.ts) is built from
 * these, divided by its SCALE.
 */
export const TUG_LAYOUT = {
  /** Overall, stern nozzle exits to the grapple pads at full reach. */
  length: 41,
  /** Docking port at the centre of the capture ring, facing forward. */
  port: { pos: vec3(17, 0, 0), axis: vec3(1, 0, 0) },
  /** Centre of the plane the grapple pads close on; a clamped boulder's surface touches here. */
  grapple: vec3(19.5, 0, 0),
  /** Radius of the ring the grapple arms hang from (the arms reach 11 m out when folded wide). */
  ringRadius: 5,
  /** Main engines: centre of the nozzle exit plane. Thrust acts along +x through the spine. */
  engine: vec3(-20, 0, 0),
  /** Manoeuvring-thruster quads: [x, y, z]. Four at the bow on booms 5 m out, four at the stern 4 m out, on the diagonals. */
  rcsQuads: [
    ...[[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([y, z]) => vec3(11, 3.54 * y, 3.54 * z)),
    ...[[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([y, z]) => vec3(-14, 2.83 * y, 2.83 * z)),
  ],
} as const;

/**
 * The tug's working parts as point-ish masses (tonnes, x position, mean square
 * distance from the spine, own length along x). Totals 150 t dry.
 */
const DRY_PARTS: { t: number; x: number; r2: number; len: number }[] = [
  { t: 18, x: 16, r2: 18, len: 4 }, // capture ring, six arms, pads, docking port
  { t: 22, x: 3.5, r2: 2.7, len: 5.5 }, // crew module: one deck for three, airlock, workshop
  { t: 12, x: -1, r2: 0.55, len: 30 }, // spine truss, cabling, plumbing
  { t: 10, x: -6, r2: 10.3, len: 11 }, // four tank shells and their insulation
  { t: 14, x: -6, r2: 55, len: 10 }, // two radiator wings, 4.6 to 10 m out to port and starboard
  { t: 66, x: -16.5, r2: 2, len: 6 }, // reactor, drive, shadow shield
  { t: 4, x: 11, r2: 25, len: 1.5 }, // bow thruster quads and booms
  { t: 4, x: -14, r2: 16, len: 1.5 }, // stern thruster quads and booms
];
const DRY_REF = 150e3;
/** Propellant (water) sits in four tanks on the diagonals round the spine, 3 m out, centred at x = -6. */
const PROP_X = -6, PROP_R2 = 3 * 3 + 0.5 * 1.6 * 1.6, PROP_SPREAD2 = (11.2 * 11.2) / 12;

export interface TugSpec {
  name: string;
  /** Empty of propellant, kg. */
  dryMass: number;
  /** Full tanks, kg. */
  propellantMass: number;
  /** Main drive thrust, N. */
  thrust: number;
  /** Main drive exhaust velocity, m/s. */
  exhaustVelocity: number;
  /** Fastest the main drive will accelerate the tug alone, m/s^2 (it throttles down when light). */
  maxAccel: number;
  /** One manoeuvring nozzle, N. */
  rcsThrust: number;
  /** Manoeuvring thrusters' exhaust velocity (reactor-heated water, from the main tanks), m/s. */
  rcsExhaustVelocity: number;
  /** Most torque the clamped pads can pass to a rock before they slip, N m. */
  clampTorque: number;
  /** Fastest the tug will roll (radiator tips, crew), rad/s. */
  maxRollRate: number;
  /** How many tugs this stands for (see tugTeam). 1 for a single tug. */
  count?: number;
}

/**
 * The tug: a compact working boat, 41 m from nozzles to grapple pads (the
 * Packet is 112 m), crewed by two to four for stints of days to weeks. Justified
 * against the Packet (9.81 m/s^2 and 8,000 km/s, for the ship alone, from a
 * 10,000 km/s exhaust):
 *  - The Packet's torch is all exhaust speed. Thrust is 2 x jet power / exhaust
 *    velocity, so a drive that runs "wet" (flooding extra water through the
 *    chamber) trades speed for push. The tug's small drive does that all the
 *    time: 120 km/s exhaust, 4 MN, 0.24 TW of jet power, against roughly
 *    20 MN and 100 TW for a ~2,000 t Packet at 1 g.
 *  - 150 t dry, 300 t of water (mass ratio 3). Alone: 132 km/s of delta-v,
 *    against the Packet's 8,000. Ample for towing, useless for a fast crossing:
 *    it flies the slow 'now' / 'cheapest' transfers, never torch runs.
 *  - Alone on full tanks it pulls 8.9 m/s^2 (held to 1 g when light). With a
 *    500 t rock (7 m) 4.2 m/s^2; with 3,000 t (13 m) 1.2 m/s^2; with a 60 m
 *    rock (~300,000 t) 0.013 m/s^2. The tanks, not the drive, set the limit:
 *    300 t of water moves a few thousand tonnes of rock home. Bigger rocks
 *    need several tugs clamped on together (tugTeam) or many tank-loads.
 *  - Thruster nozzles of 10 kN on quads 4 to 5 m from the spine: 0.36 MN m of
 *    roll torque, more than the pads' 0.2 MN m grip, so the clamp is what
 *    limits a despin. Fed from the main water tanks through reactor-heated
 *    chambers at 4 km/s.
 */
export const TUG: TugSpec = {
  name: 'tug',
  dryMass: 150e3,
  propellantMass: 300e3,
  thrust: 4e6,
  exhaustVelocity: 120e3,
  maxAccel: 9.81,
  rcsThrust: 10e3,
  rcsExhaustVelocity: 4000,
  clampTorque: 2e5,
  maxRollRate: 0.15,
  count: 1,
};

/**
 * n tugs clamped to one rock round its pole, firing together, treated as one
 * big tug: masses, propellant, thrust, thruster push and clamp grip all n
 * times one tug's; exhaust speeds and rate limits unchanged. Approximate: the
 * real team's roll inertia and thruster levers depend on how they sit on the
 * rock; this keeps one tug's geometry scaled by n.
 */
export function tugTeam(n: number, tug: TugSpec = TUG): TugSpec {
  const k = (tug.count ?? 1) * n;
  const one = (tug.count ?? 1);
  return {
    ...tug,
    name: n * one === 1 ? tug.name : `${k} tugs`,
    dryMass: (tug.dryMass / one) * k,
    propellantMass: (tug.propellantMass / one) * k,
    thrust: (tug.thrust / one) * k,
    rcsThrust: (tug.rcsThrust / one) * k,
    clampTorque: (tug.clampTorque / one) * k,
    count: k,
  };
}

/** Mass, centre of mass (x, m) and moments of inertia (roll about x; transverse about y/z) of the tug alone. */
export function tugMassModel(propellant: number, tug: TugSpec = TUG): { mass: number; comX: number; roll: number; transverse: number } {
  const k = tug.dryMass / DRY_REF; // scale the parts list for a variant tug, or a team
  let m = propellant, mx = propellant * PROP_X, roll = propellant * PROP_R2;
  for (const p of DRY_PARTS) {
    const kg = p.t * 1000 * k;
    m += kg; mx += kg * p.x; roll += kg * p.r2;
  }
  const comX = mx / m;
  let tr = propellant * ((PROP_X - comX) ** 2 + PROP_SPREAD2 + PROP_R2 / 2);
  for (const p of DRY_PARTS) {
    const kg = p.t * 1000 * k;
    tr += kg * ((p.x - comX) ** 2 + (p.len * p.len) / 12 + p.r2 / 2);
  }
  return { mass: m, comX, roll, transverse: tr };
}

/** Effective radius of the roll thrusters (average distance of the quads from the spine), m. */
const rollLever = () => TUG_LAYOUT.rcsQuads.reduce((s, q) => s + Math.hypot(q.y, q.z), 0) / TUG_LAYOUT.rcsQuads.length;

/** Roll torque with every quad firing one tangential nozzle, N m. */
export const rollTorque = (tug: TugSpec = TUG) =>
  TUG_LAYOUT.rcsQuads.reduce((s, q) => s + tug.rcsThrust * Math.hypot(q.y, q.z), 0);

// ================================================================== capture
/** What a clamp needs, like docking.ts CAPTURE but for a rough rock that is turning. */
export const CLAMP = {
  /** Grapple plane within this distance of the surface, m. */
  reach: 1.5,
  /** Fastest the contact patch may move relative to the pads, m/s. */
  speed: 0.1,
  /** Greatest mismatch between the tug's and the rock's rates of turn, rad/s (about 0.6 deg/s). */
  rate: 0.01,
  /** Greatest angle between the tug's nose and the surface normal at the contact, deg. */
  angle: 15,
  /** A tumbling rock can be matched only while it turns slower than this, rad/s (a 5-minute period). */
  tumbleRate: 0.02,
  /** Tumblers cost this much more to despin: the thrusters cannot stay lined up with a wandering spin axis. */
  tumblePenalty: 1.5,
};

/** Can this tug match the rock's rotation at all? */
export function canMatchSpin(b: Boulder, tug: TugSpec = TUG): { ok: boolean; rate: number; reason: string } {
  const rate = TAU / b.spin.period + Math.abs(b.spin.bodyRate);
  if (b.spin.tumbling && rate > CLAMP.tumbleRate) {
    return { ok: false, rate, reason: `Tumbling too fast to match (${(rate * 180 / Math.PI).toFixed(1)} deg/s; limit ${(CLAMP.tumbleRate * 180 / Math.PI).toFixed(1)})` };
  }
  if (rate > tug.maxRollRate) {
    return { ok: false, rate, reason: `Spinning too fast for the tug to roll with it (period ${b.spin.period.toFixed(0)} s)` };
  }
  return { ok: true, rate, reason: '' };
}

/**
 * Where to hold, for the honest way in: up the spin axis to a pole, rolling with
 * the rock. Returns the point to hold (system axes, `standoff` metres off the
 * surface, measured from the grapple plane), the velocity to hold it with, the
 * nose direction, and the roll rate about the tug's own x to set (rad/s; the
 * ship's w.x). pole: +1 for the end the angular momentum points out of, -1 the other.
 * For a tumbler the axis is the instantaneous spin axis, and it wanders.
 */
export function poleStation(b: Boulder, t: number, bPos: Vec3, bVel: Vec3, standoff: number, pole: 1 | -1 = 1) {
  const w = boulderOmega(b, t);
  const wm = len(w);
  const n = wm > 0 ? scale(w, pole / wm) : vec3(0, 0, pole);
  // Surface distance along n: ray from the centre through the ellipsoid.
  const q = boulderAttitude(b, t);
  const nb = qrotate(conj(q), n, vec3());
  const { x: a, y: bb, z: c } = b.axes;
  const surf = 1 / Math.sqrt((nb.x / a) ** 2 + (nb.y / bb) ** 2 + (nb.z / c) ** 2);
  const off = surf + standoff;
  const grapplePos = add(bPos, scale(n, off));
  const grappleVel = add(bVel, cross(w, scale(n, off)));
  // The tug's nose points back down the axis; it rolls at the rock's rate about it.
  return { grapplePos, grappleVel, nose: scale(n, -1), rollRate: -dot(w, n) };
}

export interface ClampReport {
  /** All limits met: clamp now. */
  ok: boolean;
  /** Why not, for the pilot. Empty when ok. */
  reason: string;
  /** Grapple plane to rock surface along the nose, m (negative: pads pressed in). Infinity if the nose misses the rock. */
  gap: number;
  /** Speed of the contact patch relative to the pads, m/s. */
  speed: number;
  /** |w_tug - w_rock|, rad/s. */
  rateMismatch: number;
  /** Nose against the surface normal, deg. */
  angle: number;
  /** Contact point, system axes (heliocentric, or whatever frame positions were given in). */
  contact: Vec3;
}

/**
 * The clamp rule. Like the docking capture rule, but the target is a turning
 * rock: the pads must be within reach of its surface, the surface under them
 * must be moving with them (slowly), the tug must be turning at the rock's rate
 * (else the pads twist off), and it must face the surface squarely.
 *   tugPos/tugVel: the tug's origin, system axes. tugQ: attitude (ship to system).
 *   tugW: rate of turn in the tug's own axes (Ship.w).
 *   bPos/bVel: the boulder's centre, same frame as the tug's.
 */
export function clampCheck(
  tugPos: Vec3, tugVel: Vec3, tugQ: Quat, tugW: Vec3, b: Boulder, t: number, bPos: Vec3, bVel: Vec3,
): ClampReport {
  const gLocal = TUG_LAYOUT.grapple;
  const gp = add(tugPos, qrotate(tugQ, gLocal, vec3()));
  const nose = qrotate(tugQ, vec3(1, 0, 0), vec3());
  const wTug = qrotate(tugQ, tugW, vec3());
  const wRock = boulderOmega(b, t);
  // Ray from the grapple plane along the nose, against the ellipsoid in the rock's own axes.
  const qb = boulderAttitude(b, t), qi = conj(qb);
  const o = qrotate(qi, sub(gp, bPos), vec3()), d = qrotate(qi, nose, vec3());
  const { x: A, y: B, z: C } = b.axes;
  const ox = o.x / A, oy = o.y / B, oz = o.z / C, dx = d.x / A, dy = d.y / B, dz = d.z / C;
  const qa = dx * dx + dy * dy + dz * dz, qbb = 2 * (ox * dx + oy * dy + oz * dz), qc = ox * ox + oy * oy + oz * oz - 1;
  const disc = qbb * qbb - 4 * qa * qc;
  let gap = Infinity, contact = gp, angle = 180;
  if (disc >= 0) {
    const s = (-qbb - Math.sqrt(disc)) / (2 * qa);
    gap = s;
    const hit = vec3(o.x + d.x * s, o.y + d.y * s, o.z + d.z * s);
    const nrm = unit(vec3(hit.x / (A * A), hit.y / (B * B), hit.z / (C * C)));
    angle = (Math.acos(Math.max(-1, Math.min(1, -dot(nrm, d)))) * 180) / Math.PI;
    contact = add(bPos, qrotate(qb, hit, vec3()));
  }
  // Velocities of the contact patch on the rock, and of the pads at the same point.
  const vRock = add(bVel, cross(wRock, sub(contact, bPos)));
  const vPads = add(tugVel, cross(wTug, sub(contact, tugPos)));
  const speed = len(sub(vPads, vRock));
  const rateMismatch = len(sub(wTug, wRock));
  const reasons: string[] = [];
  if (!(gap <= CLAMP.reach)) reasons.push(gap === Infinity ? 'not pointing at the rock' : `${gap.toFixed(1)} m short`);
  if (speed > CLAMP.speed) reasons.push(`surface moving ${speed.toFixed(2)} m/s`);
  if (rateMismatch > CLAMP.rate) reasons.push(`turn rate off by ${(rateMismatch * 180 / Math.PI).toFixed(2)} deg/s`);
  if (angle > CLAMP.angle) reasons.push(`${angle.toFixed(0)} deg off square`);
  const m = canMatchSpin(b);
  if (!m.ok) reasons.push(m.reason);
  return { ok: reasons.length === 0, reason: reasons.join('; '), gap, speed, rateMismatch, angle, contact };
}

// =================================================================== despin
export interface DespinResult {
  /** Rock's rotation rate, rad/s. */
  rate: number;
  /** Rock's moment of inertia about the despin axis, kg m^2. */
  rockInertia: number;
  /** The tug's roll inertia (it is turning with the rock once clamped), kg m^2. */
  tugInertia: number;
  /** Angular momentum of the clamped pair, N m s. */
  angularMomentum: number;
  /** Torque applied, N m: the thrusters' roll torque or the clamp's slip limit, whichever is less. */
  torque: number;
  /** Rate the pair's turn falls, rad/s^2. */
  angularDecel: number;
  /** Time to stop the pair, s. */
  time: number;
  /** Thruster impulse to stop the pair, N s. */
  impulse: number;
  /** Impulse the tug spent beforehand spinning itself up to match, N s. */
  matchImpulse: number;
  /** Propellant for both, kg. */
  propellant: number;
  /** Multiplier applied for tumbling (1 if not). */
  penalty: number;
}

/**
 * Despin after clamping, with the tug on the rock's spin axis.
 *   L = (I_rock + I_tug,roll) w, where I_rock = m (a^2 + b^2) / 5, the
 *   homogeneous ellipsoid's inertia about its short axis (the axis it spins
 *   about, which also has the largest inertia).
 *   Torque = roll thrust x lever (each of the eight quads firing one sideways
 *   nozzle at its distance from the spine), capped at the clamp's slip torque.
 *   Time = L / torque.  Impulse = L / lever.  Propellant = impulse / v_rcs.
 * The tug must first spin itself up to the rock's rate: I_tug w / lever more.
 * Tumbling rock: everything x CLAMP.tumblePenalty (1.5), because the spin axis
 * wanders and nozzles fixed to the tug only ever push partly against it; and it
 * may only be matched below CLAMP.tumbleRate (see canMatchSpin).
 */
export function despin(b: Boulder, tug: TugSpec = TUG, propellant = tug.propellantMass): DespinResult {
  const rate = TAU / b.spin.period + Math.abs(b.spin.bodyRate);
  const rockInertia = ellipsoidInertia(b.mass, b.axes).z;
  const tugInertia = tugMassModel(propellant, tug).roll;
  const penalty = b.spin.tumbling ? CLAMP.tumblePenalty : 1;
  const L = (rockInertia + tugInertia) * rate;
  const torque = Math.min(rollTorque(tug), tug.clampTorque);
  const lever = rollLever();
  const impulse = (L / lever) * penalty;
  const matchImpulse = ((tugInertia * rate) / lever) * penalty;
  return {
    rate, rockInertia, tugInertia, angularMomentum: L, torque,
    angularDecel: torque / (rockInertia + tugInertia) / penalty,
    time: (L / torque) * penalty, impulse, matchImpulse,
    propellant: (impulse + matchImpulse) / tug.rcsExhaustVelocity, penalty,
  };
}

// ================================================================== towing
/** Mass of tug, propellant aboard and rock, kg. */
export const combinedMass = (rockMass: number, propellant = TUG.propellantMass, tug: TugSpec = TUG) =>
  tug.dryMass + propellant + rockMass;

/** Towing acceleration: thrust / (tug + propellant + rock), capped at the drive's limit. m/s^2. */
export const towAccel = (rockMass: number, propellant = TUG.propellantMass, tug: TugSpec = TUG) =>
  Math.min(tug.maxAccel, tug.thrust / combinedMass(rockMass, propellant, tug));

/** Rocket equation: propellant burned to give the pair `dv`, starting with `propellant` aboard. kg. */
export function propellantFor(dv: number, rockMass: number, propellant = TUG.propellantMass, tug: TugSpec = TUG): number {
  return combinedMass(rockMass, propellant, tug) * (1 - Math.exp(-dv / tug.exhaustVelocity));
}

/** Least propellant that can give the pair `dv` (it arrives with dry tanks). kg. */
export function propellantNeeded(dv: number, rockMass: number, tug: TugSpec = TUG): number {
  return (tug.dryMass + rockMass) * (Math.exp(dv / tug.exhaustVelocity) - 1);
}

/** Delta-v left in the tanks for the pair, m/s. */
export function deltaVAvailable(rockMass: number, propellant = TUG.propellantMass, tug: TugSpec = TUG): number {
  return tug.exhaustVelocity * Math.log(combinedMass(rockMass, propellant, tug) / (tug.dryMass + rockMass));
}

/**
 * Settings for a Ship flying as this tug, with `rockMass` clamped (0 alone)
 * and `propellant` kg aboard. Assign every field to the Ship whenever a rock is
 * clamped or released, or the tanks are filled:
 *   accel, exhaustVelocity, dvCapacity, dvSpent, rcsAccel, rcsAngular.
 * dvCapacity/dvSpent are set so that Ship.propellant (a fraction of full tanks)
 * still reads true with the rock's mass counted as dry mass.
 */
export function towShipParams(rockMass: number, propellant = TUG.propellantMass, tug: TugSpec = TUG) {
  const ve = tug.exhaustVelocity;
  const base = tug.dryMass + rockMass;
  const dvCapacity = ve * Math.log((base + tug.propellantMass) / base);
  const dvLeft = ve * Math.log((base + propellant) / base);
  const m = base + propellant;
  const pitch = pairPitchInertia(rockMass, propellant, tug);
  // Thruster push along any axis: across is the weakest (the diagonal quads' sideways nozzles).
  const across = 4 * Math.SQRT1_2 * 2 * tug.rcsThrust;
  const com = pairComX(rockMass, propellant, tug);
  const levers = TUG_LAYOUT.rcsQuads.reduce((s, q) => s + Math.abs(q.x - com), 0) / 2;
  const pitchTorque = Math.SQRT1_2 * tug.rcsThrust * levers;
  return {
    accel: towAccel(rockMass, propellant, tug),
    exhaustVelocity: ve,
    dvCapacity,
    dvSpent: dvCapacity - dvLeft,
    rcsAccel: across / m,
    rcsAngular: pitchTorque / pitch,
  };
}

/** Propellant aboard (kg) from a Ship's dvCapacity and dvSpent, set up by towShipParams with the same rock. */
export function propellantFromShip(dvCapacity: number, dvSpent: number, rockMass: number, tug: TugSpec = TUG): number {
  const base = tug.dryMass + rockMass;
  return base * (Math.exp(Math.max(0, dvCapacity - dvSpent) / tug.exhaustVelocity) - 1);
}

/** The Ship's dvSpent after burning `kg` of propellant outside the main drive (despin, say). */
export function spendPropellant(dvCapacity: number, dvSpent: number, rockMass: number, kg: number, tug: TugSpec = TUG): number {
  const left = Math.max(0, propellantFromShip(dvCapacity, dvSpent, rockMass, tug) - kg);
  return dvCapacity - tug.exhaustVelocity * Math.log((tug.dryMass + rockMass + left) / (tug.dryMass + rockMass));
}

/** Where a clamped rock's centre sits on the nose line, x in tug axes, m: clamped at a pole, so a short semi-axis beyond the grapple plane. */
function rockCentreX(rockMass: number, b?: Boulder): number {
  // Without the boulder itself: a sphere of stony density.
  return TUG_LAYOUT.grapple.x + (b ? b.axes.z : Math.cbrt((3 * rockMass) / (4 * Math.PI * DENSITY.S[0])));
}

/** x of the clamped pair's centre of mass, m, tug axes (the tug's alone if rockMass is 0). */
export function pairComX(rockMass: number, propellant = TUG.propellantMass, tug: TugSpec = TUG, b?: Boulder): number {
  const t = tugMassModel(propellant, tug);
  return (t.mass * t.comX + rockMass * rockCentreX(rockMass, b)) / (t.mass + rockMass);
}

/** The clamped pair's moment of inertia for pitching/yawing about its centre of mass, kg m^2. */
export function pairPitchInertia(rockMass: number, propellant = TUG.propellantMass, tug: TugSpec = TUG, b?: Boulder): number {
  const t = tugMassModel(propellant, tug);
  if (rockMass <= 0) return t.transverse;
  const xr = rockCentreX(rockMass, b);
  const xc = (t.mass * t.comX + rockMass * xr) / (t.mass + rockMass);
  const rockOwn = b ? ellipsoidInertia(rockMass, b.axes).x : 0.4 * rockMass * (xr - TUG_LAYOUT.grapple.x) ** 2;
  return t.transverse + t.mass * (t.comX - xc) ** 2 + rockOwn + rockMass * (xr - xc) ** 2;
}

export interface Trim {
  /** Torque from the thrust line missing the centre of mass, N m. */
  torque: number;
  /** Angular acceleration it causes, rad/s^2. */
  angularAccel: number;
  /** Angle the pair has turned after `seconds` with nothing done about it, rad (1/2 alpha t^2). */
  turnAfter: (seconds: number) => number;
  /** Engine gimbal angle that puts the thrust line back through the centre of mass, rad. */
  gimbal: number;
  /** Within the drive's gimbal range (TRIM_GIMBAL_MAX)? If not, re-clamp or burn at part thrust and hold with thrusters. */
  withinGimbal: boolean;
  /** Steady sideways thruster force at the far end that would cancel the torque instead, N. */
  rcsForce: number;
}

/** How far the drive's nozzles can swivel, rad (5 deg). */
export const TRIM_GIMBAL_MAX = 5 * D2R;

/**
 * Off-centre thrust. If the rock's centre of mass is `offset` metres off the
 * tug's axis (sideways, perpendicular to the thrust), the pair's centre of mass
 * is off it by offset x m_rock / m_total, the thrust line misses it by that much
 * and the pair starts to turn: torque = thrust x miss. Trim: swing the engine
 * by atan(miss / (x_com - x_engine)) so the line passes through it.
 */
export function thrustTrim(rockMass: number, offset: number, propellant = TUG.propellantMass, tug: TugSpec = TUG, b?: Boulder): Trim {
  const t = tugMassModel(propellant, tug);
  const total = t.mass + rockMass;
  const miss = (offset * rockMass) / total;
  const F = Math.min(tug.thrust, tug.maxAccel * total);
  const torque = F * miss;
  const I = pairPitchInertia(rockMass, propellant, tug, b);
  const alpha = torque / I;
  const xc = pairComX(rockMass, propellant, tug, b);
  const arm = xc - TUG_LAYOUT.engine.x;
  const gimbal = Math.atan2(miss, arm);
  const bowLever = Math.max(...TUG_LAYOUT.rcsQuads.map((q) => q.x)) - xc;
  return {
    torque, angularAccel: alpha, turnAfter: (s: number) => 0.5 * alpha * s * s,
    gimbal, withinGimbal: Math.abs(gimbal) <= TRIM_GIMBAL_MAX, rcsForce: torque / Math.abs(bowLever),
  };
}

// ================================================================ planning
/** One level of the trip down to a station: capture into a circular orbit of radius r about a body of GM mu. */
export interface CaptureLevel {
  bodyId: string;
  mu: number;
  r: number;
}

/** Where a boulder is to be taken: a station, through the chain of bodies above it. */
export interface Destination {
  stationId: string;
  name: string;
  sunMu: number;
  /** The planet (orbiting the Sun) whose orbit the heliocentric transfer must meet. */
  planet: { id: string; mu: number; elements: Elements };
  /** Captures from the planet down: [planet, (moon)], the last at the station's orbit radius. */
  chain: CaptureLevel[];
}

/** Build a Destination for a station from the body definitions (SOL, say). */
export function destinationFor(defs: readonly BodyDef[], stationId: string): Destination {
  const byId = new Map(defs.map((d) => [d.id, d]));
  const station = byId.get(stationId);
  if (!station?.parent || !station.elements) throw new Error(`no station ${stationId}`);
  const levels: BodyDef[] = [station];
  for (let d = byId.get(station.parent); d && d.parent; d = d.parent ? byId.get(d.parent) : undefined) levels.push(d);
  const sun = byId.get(levels[levels.length - 1].parent!);
  const planet = levels[levels.length - 1];
  if (!sun || !planet.elements) throw new Error(`${stationId}: cannot find its planet`);
  // levels: station, (moon), planet. Each capture is about level k+1's body at level k's orbit radius.
  const chain: CaptureLevel[] = [];
  for (let k = levels.length - 2; k >= 0; k--) {
    const about = levels[k + 1];
    chain.push({ bodyId: about.id, mu: about.mu, r: levels[k].elements!.a });
  }
  return {
    stationId, name: station.name, sunMu: sun.mu,
    planet: { id: planet.id, mu: planet.mu, elements: planet.elements },
    chain,
  };
}

export type Verdict = 'feasible' | 'needs-more-propellant' | 'too-massive' | 'cannot-clamp' | 'no-transfer';

export interface DeliveryPlan {
  feasible: boolean;
  verdict: Verdict;
  /** For the player. */
  message: string;
  /** Departure from the boulder's orbit and arrival at the planet, s since J2000. */
  depart: number;
  arrive: number;
  /** Total time from t0 to settled at the station, s (waiting + transfer + capture burns). */
  tripTime: number;
  /** Heliocentric departure burn, m/s (estimate, with low-thrust penalty). */
  dvDepart: number;
  /** Arrival speed relative to the planet, m/s. */
  vInf: number;
  /** All capture burns down to the station's orbit, m/s (estimate, with low-thrust penalty). */
  dvCapture: number;
  /** dvDepart + dvCapture. */
  dvTotal: number;
  /** What the same burns would cost if they were instantaneous, m/s. */
  dvImpulsive: number;
  /** Towing acceleration at the start, m/s^2. */
  accel: number;
  /** Time under main thrust, s. */
  burnTime: number;
  despin: DespinResult;
  /** Propellant the whole job takes (despin + towing), kg, starting with the tanks given. If not enough, the least it would take. */
  propellant: number;
  /** Tank-loads of propellant (for this tug, or team) the job needs (1 if it fits in one). */
  tugLoads: number;
  /** Tugs clamped on together for this plan (1 unless planned with tugTeam / teamPlan). */
  tugs: number;
}

/** Towing slower than this the estimate means nothing (and the burns would last months). m/s^2. */
export const MIN_TOW_ACCEL = 1e-3;

/**
 * How far a burn lasting `burn` seconds is from impulsive, on an orbit of
 * period `period`: 0 for a short kick, tending to 1 for a burn lasting many
 * orbits. Finite-burn losses grow as the square of the arc the burn spans, so
 * x = 4 (burn / period)^2, mapped to x / (1 + x): a burn over half an orbit is
 * half way to the low-thrust limit.
 */
function arcLoss(burn: number, period: number): number {
  const x = 4 * (burn / period) ** 2;
  return x / (1 + x);
}

/** Capture from v_inf into a circular orbit of radius r: impulsive, and as a low-thrust spiral. */
function captureCost(vInf: number, mu: number, r: number, accel: number): { imp: number; dv: number; time: number } {
  const vc = Math.sqrt(mu / r);
  const imp = Math.sqrt(vInf * vInf + (2 * mu) / r) - vc;
  // Low thrust: brake v_inf away and spiral down from escape to circular (about v_c).
  const spiral = vInf + vc;
  const x = arcLoss(imp / accel, TAU * Math.sqrt((r * r * r) / mu));
  const dv = imp + (spiral - imp) * x;
  return { imp, dv, time: dv / accel };
}

/**
 * Estimate bringing a boulder to a station: ESTIMATE, not a flown trajectory.
 *  1. Clamp and despin (fails if the spin cannot be matched).
 *  2. Heliocentric transfer: a grid of departure dates (every 10 days over
 *     `window`, default 2 years) and flight times (30 to 600 days), each solved
 *     with Lambert's problem from the boulder's position to the planet's; then
 *     refined round the best. "Best" is least delta-v plus `timeValue` m/s for
 *     every year from now to arrival (default 1,000), so it will not wait two
 *     years to save a few hundred m/s. Departure burn = |v_transfer - v_boulder|;
 *     arrival v_inf = |v_transfer - v_planet|.
 *  3. Capture down the chain: at the planet from v_inf into a circular orbit at
 *     the next level's radius, then (for a moon's station) from rest at the
 *     moon into the station's orbit.
 *  4. Low-thrust penalty: each burn's time at the towing acceleration is
 *     compared with the local orbital period (see arcLoss); as the burn spans
 *     more of an orbit, a heliocentric burn costs up to 30 % more, and a
 *     capture tends to the spiral cost v_inf + v_circular instead of the
 *     Oberth-assisted impulsive one. dv = impulsive + (limit - impulsive) f.
 *  5. Rocket equation on the total with the rock as payload.
 * Not counted: the tug's own trip out to the boulder, gravity assists, and the
 * planet's own pull during the heliocentric leg (patched conics).
 */
export function planDelivery(
  b: Boulder, dest: Destination, t0: number,
  opts: { tug?: TugSpec; propellant?: number; window?: number; timeValue?: number } = {},
): DeliveryPlan {
  const tug = opts.tug ?? TUG;
  const prop0 = opts.propellant ?? tug.propellantMass;
  const window = opts.window ?? 2 * YEAR;
  const timeValue = (opts.timeValue ?? 1000) / YEAR;
  const ds = despin(b, tug, prop0);
  const prop = Math.max(0, prop0 - ds.propellant);
  const accel = towAccel(b.mass, prop, tug);
  const empty = (verdict: Verdict, message: string): DeliveryPlan => ({
    feasible: false, verdict, message, depart: t0, arrive: t0, tripTime: Infinity, dvDepart: NaN, vInf: NaN,
    dvCapture: NaN, dvTotal: NaN, dvImpulsive: NaN, accel, burnTime: NaN, despin: ds, propellant: NaN, tugLoads: Infinity,
    tugs: tug.count ?? 1,
  });
  const m = canMatchSpin(b, tug);
  if (!m.ok) return empty('cannot-clamp', m.reason);
  if (accel < MIN_TOW_ACCEL) return empty('too-massive', `Too massive: the tug would push it at only ${(accel * 1000).toFixed(2)} mm/s^2`);

  const sunMu = dest.sunMu, pmu = sunMu + dest.planet.mu;
  const r1 = vec3(), v1 = vec3(), r2 = vec3(), v2 = vec3();
  const helioPeriod = (r: number) => TAU * Math.sqrt((r * r * r) / sunMu);
  /** Impulsive cost of one departure/arrival pair. */
  const cost = (dep: number, tof: number) => {
    boulderState(b, dep, r1, v1);
    stateAt(dest.planet.elements, pmu, dep + tof, r2, v2);
    const sol = lambert(r1, r2, tof, sunMu, cross(r1, v1));
    if (!sol) return null;
    const dv1 = len(sub(sol.v1, v1));
    const vInf = len(sub(sol.v2, v2));
    let cap = 0, capImp = 0, capTime = 0, vin = vInf;
    for (const lv of dest.chain) {
      const c = captureCost(vin, lv.mu, lv.r, accel);
      cap += c.dv; capImp += c.imp; capTime += c.time;
      vin = 0; // the next level is entered from a matched, co-orbital start
    }
    const dvDep = dv1 * (1 + 0.3 * arcLoss(dv1 / accel, helioPeriod(len(r1))));
    const total = dvDep + cap;
    return { dep, tof, dvDep, dv1, vInf, cap, capImp, capTime, total, score: total + timeValue * (dep - t0 + tof) };
  };
  type C = NonNullable<ReturnType<typeof cost>>;
  let best: C | null = null;
  const better = (c: C | null) => {
    if (c && (!best || c.score < best.score - 1e-6)) best = c;
  };
  for (let dep = t0; dep <= t0 + window; dep += 10 * DAY) {
    for (let tof = 30 * DAY; tof <= 600 * DAY; tof += 15 * DAY) better(cost(dep, tof));
  }
  if (!best) return empty('no-transfer', 'No transfer found in the window');
  // Refine round the best.
  for (let pass = 0; pass < 2; pass++) {
    const b0: C = best;
    const sd = pass ? 1 * DAY : 3 * DAY, st = pass ? 1 * DAY : 3 * DAY;
    for (let i = -4; i <= 4; i++) {
      for (let j = -4; j <= 4; j++) {
        const dep = b0.dep + i * sd, tof = b0.tof + j * st;
        if (dep >= t0 && tof > DAY) better(cost(dep, tof));
      }
    }
  }
  const c: C = best!;
  const dvTotal = c.total;
  const burnTime = dvTotal / accel;
  const tripTime = c.dep - t0 + c.tof + c.capTime;
  const needed = propellantNeeded(dvTotal, b.mass, tug) + ds.propellant;
  const loads = Math.max(1, Math.ceil(needed / tug.propellantMass));
  const fits = needed <= prop0;
  const used = fits ? propellantFor(dvTotal, b.mass, prop, tug) + ds.propellant : needed;
  const days = (s: number) => (s / DAY).toFixed(0);
  const kt = (kg: number) => (kg / 1e6).toFixed(kg < 1e7 ? 2 : 0);
  const n = tug.count ?? 1;
  const who = n === 1 ? 'one tug' : `${n} tugs`;
  return {
    feasible: fits,
    verdict: fits ? 'feasible' : 'needs-more-propellant',
    message: fits
      ? `${b.name} to ${dest.name} with ${who}: ${(dvTotal / 1000).toFixed(2)} km/s, ${kt(used)} kt of propellant, ${days(tripTime)} days`
      : `${b.name} is too heavy for ${who}: ${(dvTotal / 1000).toFixed(2)} km/s takes ${kt(needed)} kt of propellant, ${loads} tank-loads`,
    depart: c.dep, arrive: c.dep + c.tof, tripTime,
    dvDepart: c.dvDep, vInf: c.vInf, dvCapture: c.cap, dvTotal, dvImpulsive: c.dv1 + c.capImp,
    accel, burnTime, despin: ds, propellant: used, tugLoads: loads, tugs: n,
  };
}

/**
 * The fewest tugs (clamped on together, see tugTeam) that can bring the boulder
 * to the destination on one fill of their tanks, up to maxTugs (default 12),
 * and the plan for that team. If even maxTugs cannot, returns the plan for
 * maxTugs (not feasible) with `tugsNeeded` estimated beyond it (Infinity if no
 * number of tugs will do: the delta-v is more than a tug can give even itself
 * plus its share of rock).
 * Search: one plan for a single tug; from its delta-v, the rocket equation
 * gives an upper bound on the team (more tugs push harder, so the low-thrust
 * penalty, and the delta-v, can only fall); then bisect down to the fewest.
 */
export function teamPlan(
  b: Boulder, dest: Destination, t0: number,
  opts: { tug?: TugSpec; window?: number; timeValue?: number; maxTugs?: number } = {},
): DeliveryPlan & { tugsNeeded: number } {
  const one = opts.tug ?? TUG;
  const max = opts.maxTugs ?? 12;
  const plan = (n: number) => planDelivery(b, dest, t0, { window: opts.window, timeValue: opts.timeValue, tug: tugTeam(n, one) });
  const p1 = plan(1);
  if (p1.feasible || p1.verdict === 'cannot-clamp' || p1.verdict === 'no-transfer') return { ...p1, tugsNeeded: p1.feasible ? 1 : Infinity };
  // n tugs suffice if n P >= (n D + M) f  (f = e^(dv/ve) - 1, despin aside), i.e. n >= M f / (P - D f).
  const f = Math.exp(p1.dvTotal / one.exhaustVelocity) - 1;
  const room = one.propellantMass - one.dryMass * f;
  if (!(room > 0)) return { ...p1, tugsNeeded: Infinity };
  const upper = Math.max(2, Math.ceil((b.mass * f + p1.despin.propellant) / room) + 1);
  if (upper > max) {
    const pm = plan(max);
    if (pm.feasible) return { ...pm, tugsNeeded: max };
    return { ...pm, tugsNeeded: upper };
  }
  let lo = 1, hi = upper, best = plan(upper);
  if (!best.feasible) return { ...best, tugsNeeded: Infinity };
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    const pm = plan(mid);
    if (pm.feasible) { hi = mid; best = pm; } else lo = mid;
  }
  return { ...best, tugsNeeded: hi };
}

// =================================================================== hazard
export interface HazardTarget {
  id: string;
  /** Its orbit about the same parent as the boulder. */
  elements: Elements;
  /** GM for its orbit (Body.orbitMu). */
  mu: number;
  /** Its radius, m (0 for a point). */
  radius: number;
  /** How close counts as endangering it, m, beyond its radius. */
  clearance: number;
}

export interface Hazard {
  kind: 'impact' | 'close';
  /** The target's id, or the parent's. */
  id: string;
  /** When the danger starts (entering the clearance zone, or striking the surface), s. */
  t: number;
  /** Closest approach to the target's centre found, m. */
  distance: number;
}

/**
 * Will this orbit (a towed boulder's, about `parent`) strike the parent, or
 * pass within a target's radius + clearance, before t0 + horizon? Returns
 * every such event, earliest first. Uses the same safe stepping as the ship's
 * encounter search: step by (gap / fastest possible closing speed), so nothing
 * is jumped over however small the target, and far-off stretches go by in a
 * few steps.
 */
export function hazardCheck(
  el: Elements, parent: { id: string; mu: number; radius: number }, targets: readonly HazardTarget[],
  t0: number, horizon: number,
): Hazard[] {
  const out: Hazard[] = [];
  const tEnd = t0 + horizon;
  const mu = parent.mu;
  let tImpact = Infinity;
  if (periapsis(el) < parent.radius) {
    const t = timeAtRadius(el, mu, parent.radius, t0, true);
    if (t !== null && t <= tEnd) {
      tImpact = t;
      out.push({ kind: 'impact', id: parent.id, t, distance: parent.radius });
    }
  }
  const pa = vec3(), pb = vec3();
  const vRock = Math.sqrt((mu * (1 + Math.min(el.e, 0.999999))) / periapsis(el)) * (el.e >= 1 ? 1.5 : 1);
  const dist = (tg: HazardTarget, t: number) => {
    stateAt(el, mu, t, pa);
    stateAt(tg.elements, tg.mu, t, pb);
    return Math.hypot(pa.x - pb.x, pa.y - pb.y, pa.z - pb.z);
  };
  for (const tg of targets) {
    const zone = tg.radius + tg.clearance;
    if (periapsis(el) > apoapsis(tg.elements) + zone || apoapsis(el) < periapsis(tg.elements) - zone) continue;
    const vSum = vRock + Math.sqrt((tg.mu * (1 + tg.elements.e)) / periapsis(tg.elements));
    const floor = (0.2 * zone) / vSum;
    const stop = Math.min(tEnd, tImpact);
    let t = t0, d = dist(tg, t0);
    let inside = d < zone;
    let entered = inside ? t0 : NaN, closest = d;
    for (let guard = 0; t < stop && guard < 400000; guard++) {
      const tn = Math.min(stop, t + Math.max(floor, inside ? floor : (d - zone) / vSum));
      const dn = dist(tg, tn);
      if (dn < zone && !inside) {
        let lo = t, hi = tn;
        for (let k = 0; k < 40; k++) {
          const mid = (lo + hi) / 2;
          if (dist(tg, mid) < zone) hi = mid;
          else lo = mid;
        }
        entered = hi;
        inside = true;
      }
      if (inside) closest = Math.min(closest, dn);
      if (inside && dn >= zone) break; // passed through: one event per target is enough
      t = tn;
      d = dn;
    }
    if (!Number.isNaN(entered)) {
      out.push({ kind: closest < tg.radius ? 'impact' : 'close', id: tg.id, t: entered, distance: closest });
    }
  }
  return out.sort((a, b) => a.t - b.t);
}

// ================================================================== outcome
export interface Delivery {
  boulderId: string;
  stationId: string;
  /** Whole boulder, tonnes. */
  mass: number;
  /** Tonnes of each resource class, for the economy to price. */
  resources: Resources;
}

/** Hand a boulder over at a station. What it yields is decided here; what it is worth is the economy's business. */
export function deliver(b: Boulder, stationId: string): Delivery {
  return { boulderId: b.id, stationId, mass: b.mass / 1000, resources: { ...b.resources } };
}
