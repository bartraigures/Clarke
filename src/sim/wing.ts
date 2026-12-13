// Wings (docs/wings.md stages W0-W1): lifting surfaces as class data, their
// coefficients across angle of attack and Mach, the forces and moments of a
// winged craft built up from its components, trim, and the flight envelope
// of any world worked out from its air record, gravity and spin alone (no
// world is named here: Sol's worlds are data points like any other).
//
// Axes: the game's ship axes, x forward (nose), y left, z up (keel-up), with
// the origin at the centre of mass. Rates: p about x (positive rolls her
// right: the left wing rises), q about y (positive pitches her nose DOWN),
// r about z (positive yaws her nose LEFT). Controls are -1..1 commands:
// elev positive = stick back (nose up), ail positive = roll right, rud
// positive = nose right.
//
// The model (docs/wings.md 2.1-2.2):
//   - each surface is cut into spanwise strips; each strip sees its own local
//     flow (her velocity through the air plus w x r), so roll damping, a
//     wing dropping first in a stall, dihedral effect, weathercock stability
//     and the tail's pitch damping all come out of the geometry;
//   - lift slope from Helmbold / DATCOM with Prandtl-Glauert below Mach 0.9,
//     Ackeret above 1.2, blended between;
//   - a lift curve linear to 0.8 CLmax, rounded to CLmax, then falling to the
//     flat plate (CN = CD90 sin alpha) past the stall;
//   - drag CD0 + CL^2 / (pi A e) + wave drag past the critical Mach (Korn's
//     drag divergence, Lock's fourth-power rise);
//   - downwash at the tail 2 CL_wing / (pi A) (no lag: the alpha-dot damping
//     is left out, the tail's pitch-rate damping is kept);
//   - a fuselage with axial drag, cross-flow drag and a destabilising Munk
//     moment.
import type { Vec3 } from './kepler';
import type { BodyDef } from './sol';
import { airOf, density, heightOfPressure, pressure, soundSpeed, temperature, G0, type Air } from './aero';

const D = Math.PI / 180;

// =====================================================================
// 1. Class data
// =====================================================================

/** One lifting surface (wing, tailplane, fin). */
export interface LiftSurface {
  kind: 'wing' | 'htail' | 'fin';
  /** Planform area, m^2, and span, m (a fin: its height; area and span of the whole surface, both halves for a wing or tailplane). */
  S: number;
  b: number;
  /** Aspect ratio to use for lift slope and induced drag, if not b^2/S (a fin under a T-tail's end plate acts larger). */
  Aeff?: number;
  /** Quarter-chord sweep, rad; taper ratio tip / root chord; thickness ratio. */
  sweep: number;
  taper: number;
  tc: number;
  /** Aerodynamic centre of the root (a fin: its foot; a fin with y set stands there, its rudder acting the same way as a central fin's), body axes, m. */
  at: Vec3;
  /** Dihedral, rad (wing and tailplane), incidence and tip washout (twist, nose down at the tip), rad. */
  dihedral: number;
  incidence: number;
  twist: number;
  /** Section CLmax (per strip, clean), CD0 on its own area. */
  clMax: number;
  cd0: number;
  /** Oswald factor for its induced drag. */
  e: number;
  /** Strips each side (a fin: strips in all). */
  strips: number;
  /**
   * Its control surface: effectiveness tau (about 0.5 at 30% chord), largest
   * deflection, rad, and the strips it covers (outermost `from` share of the
   * semi-span and out). A wing's with `pitch` set are elevons: they take the
   * elevator command too (times `pitch`) mixed with the ailerons', the sum
   * held within their stops.
   */
  ctrl?: { tau: number; max: number; from?: number; pitch?: number };
  /** Flaps (or slats) across the inner `flapSpan` share of the semi-span (wing only). */
  flapSpan?: number;
  /** Section pitching moment about the quarter chord at zero lift (reflex: positive, nose up), on its own area and chord. */
  cm0?: number;
}

/** Flap notches (docs/wings.md 2.1): per notch its deflection, rad, the zero-lift shift (rad of alpha), the CLmax added, CD0 added and the section pitching moment (negative: nose down). */
export interface Flaps {
  deg: number[];
  shift: number[];
  dClMax: number[];
  dCd0: number[];
  cm: number[];
}

/**
 * The fuselage: axial drag area (m^2, everything not a lifting surface: hull,
 * nacelles, gear fairings), cross-flow areas (side and plan, m^2) spread
 * evenly along `length` about the centroid `at` (each station sees its own
 * cross-flow, rates included: the hull's own pitch and yaw damping, which
 * matters in a spin), and the Munk moment's effective volume, m^3.
 */
export interface Fuselage {
  cdA: number;
  side: number;
  plan: number;
  cdc: number;
  at: Vec3;
  length: number;
  munk: number;
  /** Its wave drag sets in past this Mach. */
  mcrit: number;
}

/** The air-breathing engine (sim/airbreather.ts): caloric heat into the air through an exchanger, a turbine driving ducted fans in tilting nacelles. */
export interface AirBreatherSpec {
  /** Heat into the air at full throttle, W. */
  heat: number;
  /** Compressor pressure ratio, peak gas temperature (the exchanger wall), K, compressor and turbine efficiencies. */
  pr: number;
  T4: number;
  etaC: number;
  etaT: number;
  /** Share of shaft power the fans turn into jet power (momentum theory's ideal). */
  fanEff: number;
  /** Fan disc area, all ducts together, m^2. */
  area: number;
  /** Tip speed limit, m/s, and as a share of the local speed of sound. */
  tip: number;
  tipMach: number;
  /** Static thrust cap T <= capK rho A Vtip^2 (CHECK the 0.25 for ducted fans). */
  capK: number;
  /** The fans fade out between these flight Mach numbers (inlet and fan choke). */
  fade: [number, number];
  /** Nacelle tilt: largest (hover), rad, and the rate, rad/s. */
  tiltMax: number;
  tiltRate: number;
  /** The nacelles' pivot, body axes, m (the thrust acts there). */
  pivot: Vec3;
  /** Hottest air the inlet takes, K (the exchanger has to dump heat into it). */
  maxAirT: number;
}

export interface WingClass {
  id: string;
  name: string;
  /** Gross mass the figures are quoted at, kg. */
  mass: number;
  /** Principal moments of inertia at `mass`, kg m^2 (x roll, y pitch, z yaw); scaled with mass. */
  inertia: Vec3;
  surfaces: LiftSurface[];
  fuselage: Fuselage;
  flaps: Flaps;
  /** Reference area (the wing's), m^2, chord (mean), m, and span, m. */
  sref: number;
  cref: number;
  bref: number;
  /** Structural limit load, Earth g (positive, negative); ultimate is 1.5 times. */
  limit: [number, number];
  /** Hull rating, bar outside (sim/giant.ts crushOf). */
  crushBar: number;
  engine: AirBreatherSpec;
  /** Bleed-air puffers (reaction control valves): angular acceleration each axis at `mass`, rad/s^2. */
  puff: number;
  /** Control surface rate limit, rad/s (docs/wings.md: 40 deg/s). */
  ctrlRate: number;
  /** Height of her centre of mass over her wheels' contact, m. */
  gearHeight: number;
}

/**
 * The gig (docs/wings.md 5, art/concepts/gig-sheet.png): a tailless blended
 * flying wing, 26 m span, 16 m long at the centre, 26 t. The planform
 * (render/ships/gig.ts GIG_PLANFORM: 200 m^2 with the centre body) flies here
 * as its equivalent trapezoid of the same area, span, mean chord and
 * quarter-chord line: 33 deg of quarter-chord sweep, taper 0.12, 4 deg of
 * washout and a reflexed section (Cm0 +0.025) so she trims with the elevons
 * near neutral, 2 deg of dihedral. Elevons over the outer 65% of the span
 * do pitch and roll; two tip fins with rudders (winglets, 4 m^2 each, 6.5 m
 * behind her centre of mass) give yaw. No flaps on a tailless wing (their
 * nose-down moment cannot be trimmed): the three notches are leading-edge
 * slats, full span, more CLmax for little moment. Four buried lift fans and
 * two tilting cruise fans, 100 MW of caloric heat, the same disc area as
 * before (sim/airbreather.ts sees one thrust axis: the cruise fans' tilt).
 */
export const GIG: WingClass = {
  id: 'gig',
  name: 'Gig',
  mass: 26000,
  inertia: { x: 3.8e5, y: 4.4e5, z: 8.0e5 },
  sref: 202,
  cref: 9.5,
  bref: 26,
  surfaces: [
    {
      kind: 'wing', S: 202, b: 26, sweep: 33 * D, taper: 0.12, tc: 0.12, at: { x: 2.6, y: 0, z: 0.3 },
      dihedral: 2 * D, incidence: 1.5 * D, twist: 4 * D, clMax: 1.35, cd0: 0.0075, e: 0.82, strips: 6, cm0: 0.005,
      ctrl: { tau: 0.5, max: 30 * D, from: 0.4, pitch: 1 }, flapSpan: 1,
    },
    ...[1, -1].map((side): LiftSurface => ({
      kind: 'fin', S: 3.8, b: 2.6, Aeff: 1.8, sweep: 35 * D, taper: 0.53, tc: 0.09, at: { x: -6.3, y: side * 13, z: 0.72 },
      dihedral: 0, incidence: 0, twist: 0, clMax: 1.1, cd0: 0.008, e: 0.8, strips: 1,
      ctrl: { tau: 0.5, max: 25 * D },
    })),
  ],
  // CD0 0.0092 on 202 m^2 (1.86 m^2 in all): 1.52 wing and centre body, 0.06 fins, the rest cruise-fan pods, canopy, louvre seams, gear doors.
  fuselage: { cdA: 0.28, side: 40, plan: 8, cdc: 1.0, at: { x: -1, y: 0, z: 0 }, length: 16, munk: 10, mcrit: 0.75 },
  flaps: {
    deg: [0, 10, 20, 30],
    shift: [0, -0.5 * D, -1 * D, -1.5 * D],
    dClMax: [0, 0.14, 0.27, 0.38],
    dCd0: [0, 0.002, 0.006, 0.012],
    cm: [0, -0.003, -0.006, -0.01],
  },
  limit: [3.8, -1.5],
  crushBar: 5,
  engine: {
    heat: 100e6, pr: 8, T4: 1600, etaC: 0.85, etaT: 0.9, fanEff: 0.85, area: 4 * Math.PI * 1.4 * 1.4,
    tip: 260, tipMach: 0.9, capK: 0.25, fade: [0.85, 1.0], tiltMax: 95 * D, tiltRate: 8 * D, pivot: { x: 0, y: 0, z: 0.3 }, maxAirT: 500,
  },
  puff: 0.6,
  ctrlRate: 40 * D,
  gearHeight: 2.6,
};

export const WING_CLASSES: Record<string, WingClass> = { gig: GIG };

// =====================================================================
// 2. Coefficients
// =====================================================================

/** Aspect ratio of a surface. */
export const aspect = (s: LiftSurface) => s.Aeff ?? (s.b * s.b) / s.S;

/**
 * Lift-curve slope of a whole surface, per rad: Helmbold / DATCOM below Mach
 * 0.9 (2 pi A / (2 + sqrt(A^2 (beta^2 + tan^2 sweep) + 4)), with beta =
 * sqrt(1 - M^2): Prandtl-Glauert built in), Ackeret 4 / sqrt(M^2 - 1) above
 * 1.2 (no more than the subsonic value at 0.9), linear between.
 */
export function liftSlope(A: number, sweep: number, M: number): number {
  const t2 = Math.tan(sweep) ** 2;
  const sub = (m: number) => (2 * Math.PI * A) / (2 + Math.sqrt(A * A * (1 - m * m + t2) + 4));
  if (M <= 0.9) return sub(Math.max(0, M));
  const a09 = sub(0.9);
  const sup = (m: number) => Math.min(a09, 4 / Math.sqrt(m * m - 1));
  if (M >= 1.2) return sup(M);
  const f = (M - 0.9) / 0.3;
  return a09 + f * (sup(1.2) - a09);
}

/** Critical Mach of a section (Korn's drag divergence less Lock's 0.108), at a lift coefficient. */
export function criticalMach(tc: number, sweep: number, CL: number): number {
  const c = Math.cos(sweep);
  const mdd = 0.87 / c - tc / (c * c) - Math.abs(CL) / (10 * c * c * c);
  return mdd - Math.cbrt(0.1 / 80);
}

/** Wave drag coefficient (Lock): 20 (M - Mcrit)^4 past the critical Mach, held from Mach 1.2. */
export function waveDrag(M: number, mcrit: number): number {
  const x = Math.min(M, 1.2) - mcrit;
  return x > 0 ? 20 * x * x * x * x : 0;
}

/** Flat-plate normal force coefficient broadside (CHECK: 1.2 for a finite wing). */
export const CD90 = 1.2;
/** Past the lift peak the flow is fully separated this much further on, rad. */
const STALL_SPAN = 6 * D;

const smooth = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const wrap = (a: number) => (a > Math.PI ? a - 2 * Math.PI : a < -Math.PI ? a + 2 * Math.PI : a);

export interface Section {
  CL: number;
  CD: number;
  /** 0 attached, 1 fully separated. */
  sep: number;
}

/**
 * A strip's lift and drag at its effective angle ae (rad, any value: flying
 * backwards or upside down is fine): lift slope a, CLmax, CD0 and induced
 * factor k = 1 / (pi A e). Linear to 0.8 CLmax, a parabola up to CLmax (at
 * 1.2 CLmax / a), then blended over STALL_SPAN to the flat plate.
 */
export function section(ae: number, a: number, clMax: number, cd0: number, k: number, out: Section): Section {
  ae = wrap(ae);
  const x = Math.abs(ae), sg = ae < 0 ? -1 : 1;
  const as = clMax / a, a1 = 0.8 * as, ap = 1.2 * as;
  let att: number;
  if (x <= a1) att = a * x;
  else if (x <= ap) { const d = x - a1; att = 0.8 * clMax + a * d - (a * d * d) / (0.8 * as); }
  else att = clMax;
  att *= sg;
  const s = smooth((x - ap) / STALL_SPAN);
  const sn = Math.sin(ae), cs = Math.cos(ae);
  out.CL = (1 - s) * att + s * CD90 * sn * cs;
  out.CD = cd0 + (1 - s) * k * att * att + s * CD90 * sn * sn;
  out.sep = s;
  return out;
}

// =====================================================================
// 3. Strips and the build-up of forces and moments
// =====================================================================

interface Strip {
  surf: number;
  kind: LiftSurface['kind'];
  S: number;
  c: number;
  /** Position, body axes. */
  px: number; py: number; pz: number;
  /** Normal (the lift side): n.x is 0 (chord along x). */
  ny: number; nz: number;
  /** Fixed angle added: incidence and twist. */
  inc: number;
  /** Control: +1 / -1 with the command's sense (0: none). */
  ctl: number;
  flap: boolean;
}

const STRIPS = new WeakMap<WingClass, Strip[]>();

/** The class's strips (memoised). Wing and tailplane: `strips` each side, left (y > 0) first; a fin: `strips` up its height. */
export function stripsOf(cls: WingClass): Strip[] {
  const hit = STRIPS.get(cls);
  if (hit) return hit;
  const out: Strip[] = [];
  cls.surfaces.forEach((s, si) => {
    const n = s.strips;
    const half = s.kind === 'fin' ? s.b : s.b / 2;
    const cr = s.kind === 'fin' ? (2 * s.S) / (s.b * (1 + s.taper)) : (2 * s.S) / (s.b * (1 + s.taper));
    const chordAt = (eta: number) => cr * (1 - (1 - s.taper) * eta);
    const sides = s.kind === 'fin' ? [0] : [1, -1];
    for (const side of sides) {
      for (let i = 0; i < n; i++) {
        const e0 = i / n, e1 = (i + 1) / n, em = (e0 + e1) / 2;
        const area = (half * (e1 - e0) * (chordAt(e0) + chordAt(e1))) / 2;
        const c = chordAt(em);
        const dist = half * em;
        const sx = s.at.x - dist * Math.tan(s.sweep);
        const px = sx;
        let py = 0, pz = s.at.z, ny = 0, nz = 1;
        if (s.kind === 'fin') { py = s.at.y; pz = s.at.z + dist; ny = 1; nz = 0; }
        else {
          py = side * dist * Math.cos(s.dihedral);
          pz = s.at.z + dist * Math.sin(s.dihedral);
          // Dihedral tips the left half's normal towards -y and the right's towards +y.
          ny = -side * Math.sin(s.dihedral);
          nz = Math.cos(s.dihedral);
        }
        let ctl = 0;
        if (s.ctrl) {
          if (s.kind === 'wing') ctl = em >= (s.ctrl.from ?? 0) ? side : 0; // ailerons: + on the left for a right roll
          else ctl = 1;
        }
        out.push({
          surf: si, kind: s.kind, S: area, c, px, py, pz, ny, nz,
          inc: s.incidence - s.twist * em, ctl, flap: s.kind === 'wing' && em <= (s.flapSpan ?? 0),
        });
      }
    }
  });
  STRIPS.set(cls, out);
  return out;
}

/** What the air does at one instant: the inputs. */
export interface AeroIn {
  rho: number;
  /** Speed of sound, m/s. */
  a: number;
  /** Velocity of her centre of mass through the air, body axes, m/s. */
  u: Vec3;
  /** Body rates, rad/s. */
  w: Vec3;
  elev: number;
  ail: number;
  rud: number;
  /** Flap notch index. */
  flap: number;
}

/** ...and what comes out. */
export interface AeroOut {
  /** Force, N, and moment about the centre of mass, N m, body axes. */
  F: Vec3;
  M: Vec3;
  V: number;
  mach: number;
  q: number;
  /** Angle of attack and sideslip at the centre of mass, rad (sideslip positive: the wind from her right). */
  alpha: number;
  beta: number;
  /** The wing's lift coefficient, and the share of the wing's span separated (stalled), 0-1. */
  wingCL: number;
  stalled: number;
}

export const newAeroOut = (): AeroOut => ({ F: { x: 0, y: 0, z: 0 }, M: { x: 0, y: 0, z: 0 }, V: 0, mach: 0, q: 0, alpha: 0, beta: 0, wingCL: 0, stalled: 0 });

const secS: Section = { CL: 0, CD: 0, sep: 0 };
/** Stations along the fuselage for its cross-flow. */
const FUSE_STATIONS = 6;
const slopeS = new Float64Array(8), kS = new Float64Array(8), mcS = new Float64Array(8);

/**
 * Forces and moments on her from the air, built up strip by strip (body
 * axes, about her centre of mass). Never NaN: at zero air speed every
 * strip with no flow is skipped.
 */
export function wingAero(cls: WingClass, inp: AeroIn, out: AeroOut = newAeroOut()): AeroOut {
  const { u, w, rho } = inp;
  const F = out.F, M = out.M;
  F.x = F.y = F.z = M.x = M.y = M.z = 0;
  const V = Math.hypot(u.x, u.y, u.z);
  out.V = V;
  out.mach = inp.a > 0 ? V / inp.a : 0;
  out.q = 0.5 * rho * V * V;
  out.alpha = V > 1e-9 ? Math.atan2(-u.z, u.x) : 0;
  out.beta = V > 1e-9 ? Math.asin(Math.max(-1, Math.min(1, -u.y / V))) : 0;
  out.wingCL = 0;
  out.stalled = 0;
  if (!(rho > 0)) return out;
  const surfs = cls.surfaces;
  const mach = out.mach;
  for (let i = 0; i < surfs.length; i++) {
    const s = surfs[i], A = aspect(s);
    slopeS[i] = liftSlope(A, s.sweep, mach);
    kS[i] = 1 / (Math.PI * A * s.e);
    mcS[i] = criticalMach(s.tc, s.sweep, 0);
  }
  const fl = Math.max(0, Math.min(cls.flaps.deg.length - 1, Math.round(inp.flap)));
  const fShift = cls.flaps.shift[fl], fCl = cls.flaps.dClMax[fl], fCd = cls.flaps.dCd0[fl], fCm = cls.flaps.cm[fl];
  const strips = stripsOf(cls);
  let wingLift = 0, wingArea = 0, sepSpan = 0, wingStrips = 0, eps = 0, epsDone = false;
  for (let j = 0; j < strips.length; j++) {
    const st = strips[j];
    const s = surfs[st.surf];
    if (st.kind !== 'wing' && !epsDone) {
      // Downwash at the tail from the wing's lift (all wing strips come first).
      const qinf = 0.5 * rho * V * V;
      const CLw = qinf > 1e-9 && wingArea > 0 ? wingLift / (qinf * wingArea) : 0;
      out.wingCL = CLw;
      const wA = aspect(surfs[0]);
      eps = Math.max(-0.3, Math.min(0.3, (2 * CLw) / (Math.PI * wA)));
      epsDone = true;
    }
    // The strip's velocity through the air: u + w x p.
    const ux = u.x + (w.y * st.pz - w.z * st.py);
    const uy = u.y + (w.z * st.px - w.x * st.pz);
    const uz = u.z + (w.x * st.py - w.y * st.px);
    const vc = ux, vn = uy * st.ny + uz * st.nz;
    const Vp2 = vc * vc + vn * vn;
    if (st.kind === 'wing') { wingArea += st.S; wingStrips++; }
    if (Vp2 < 1e-12) continue;
    const Vp = Math.sqrt(Vp2);
    let shift = st.inc;
    let clMax = s.clMax, cd0 = s.cd0, cm = s.cm0 ?? 0;
    if (st.kind === 'wing') {
      if (st.flap) { shift += fShift; clMax += fCl; cd0 += fCd; cm += fCm; }
      if (st.ctl && s.ctrl) {
        // Ailerons (+ on the left for a right roll); elevons add the elevator (stick back: trailing edges up, less lift out there, behind her: nose up).
        const d = st.ctl * inp.ail - (s.ctrl.pitch ?? 0) * inp.elev;
        shift += s.ctrl.tau * s.ctrl.max * Math.max(-1, Math.min(1, d));
      }
    } else if (st.kind === 'htail') {
      shift -= eps;
      if (s.ctrl) shift -= s.ctrl.tau * s.ctrl.max * inp.elev; // stick back: trailing edge up, the tail pushes down
    } else if (s.ctrl) {
      shift += s.ctrl.tau * s.ctrl.max * inp.rud; // nose right: the fin pushes left (+y) behind her
    }
    const alpha = Math.atan2(-vn, vc);
    section(alpha + shift, slopeS[st.surf], clMax, cd0, kS[st.surf], secS);
    // Wave drag past the critical Mach (at the strip's own lift).
    const mLoc = inp.a > 0 ? Vp / inp.a : 0;
    const CD = secS.CD + waveDrag(mLoc, criticalMach(s.tc, s.sweep, secS.CL));
    const qS = 0.5 * rho * Vp2 * st.S;
    const k = qS / Vp;
    const lift = k * secS.CL, drag = k * CD;
    // Lift along (vc n - vn c) / Vp, drag along -(vc c + vn n) / Vp, with c = x.
    const fx = -lift * vn - drag * vc;
    const fa = lift * vc - drag * vn; // along n
    const fy = fa * st.ny, fz = fa * st.nz;
    F.x += fx; F.y += fy; F.z += fz;
    M.x += st.py * fz - st.pz * fy;
    M.y += st.pz * fx - st.px * fz;
    M.z += st.px * fy - st.py * fx;
    if (cm !== 0) {
      // Section moment about c x n = (0, -nz, ny): nose up for positive Cm.
      const mc = qS * st.c * cm;
      M.y += -st.nz * mc;
      M.z += st.ny * mc;
    }
    if (st.kind === 'wing') {
      wingLift += lift * vc / Vp; // its lift's share along its normal (the wing's lift, near enough)
      sepSpan += secS.sep;
    }
  }
  if (!epsDone) out.wingCL = 0;
  out.stalled = wingStrips ? sepSpan / wingStrips : 0;
  // The fuselage: axial drag at the centre of mass (with its own wave drag), cross-flow drag station by station, Munk moment.
  const fu = cls.fuselage;
  if (V > 1e-9) {
    const cdA = fu.cdA * (1 + waveDrag(mach, fu.mcrit) / 0.02);
    const kd = 0.5 * rho * V * cdA;
    F.x += -kd * u.x;
    const n = FUSE_STATIONS;
    const ky = (0.5 * rho * fu.cdc * fu.side) / n, kz = (0.5 * rho * fu.cdc * fu.plan) / n;
    for (let i = 0; i < n; i++) {
      const px = fu.at.x + fu.length * (0.5 - (i + 0.5) / n), py = fu.at.y, pz = fu.at.z;
      const sy = u.y + (w.z * px - w.x * pz), sz = u.z + (w.x * py - w.y * px);
      const cy = -ky * Math.abs(sy) * sy, cz = -kz * Math.abs(sz) * sz;
      F.y += cy; F.z += cz;
      M.x += py * cz - pz * cy;
      M.y += -px * cz;
      M.z += px * cy;
    }
    // Munk: rho V_eff u_x (0, u_z, -u_y), turning her broadside to the flow.
    M.y += rho * fu.munk * u.x * u.z;
    M.z += -rho * fu.munk * u.x * u.y;
  }
  return out;
}

// =====================================================================
// 4. Trim: steady, wings-level flight at a speed (no thrust)
// =====================================================================

/** Extra force and moment at a trim point (her thrust), body axes; added to the air's. */
export type ExtraLoad = (alpha: number, out: { F: Vec3; M: Vec3 }) => void;

export interface TrimPoint {
  alpha: number;
  elev: number;
  /** Total lift and drag (wind axes), N, and their coefficients on the reference area. */
  L: number;
  D: number;
  CL: number;
  CD: number;
  /** Pitching moment left over, N m (0 when it trimmed). */
  My: number;
  ok: boolean;
}

const tIn: AeroIn = { rho: 0, a: 0, u: { x: 0, y: 0, z: 0 }, w: { x: 0, y: 0, z: 0 }, elev: 0, ail: 0, rud: 0, flap: 0 };
const tOut = newAeroOut();
const tExtra = { F: { x: 0, y: 0, z: 0 }, M: { x: 0, y: 0, z: 0 } };

/** Lift, drag and pitching moment at alpha and elevator, wings level, no rates (wind axes; lift up the plane of symmetry). */
export function liftDragAt(cls: WingClass, rho: number, a: number, V: number, alpha: number, elev: number, flap: number, extra?: ExtraLoad): { L: number; D: number; My: number } {
  tIn.rho = rho; tIn.a = a;
  tIn.u.x = V * Math.cos(alpha); tIn.u.y = 0; tIn.u.z = -V * Math.sin(alpha);
  tIn.elev = elev; tIn.flap = flap;
  wingAero(cls, tIn, tOut);
  let Fx = tOut.F.x, Fz = tOut.F.z, My = tOut.M.y;
  if (extra) {
    tExtra.F.x = tExtra.F.y = tExtra.F.z = tExtra.M.x = tExtra.M.y = tExtra.M.z = 0;
    extra(alpha, tExtra);
    Fx += tExtra.F.x; Fz += tExtra.F.z; My += tExtra.M.y;
  }
  const ca = Math.cos(alpha), sa = Math.sin(alpha);
  // Wind axes: drag along -u = (-cos a, 0, sin a); lift = (sin a, 0, cos a).
  return { L: Fx * sa + Fz * ca, D: -(Fx * ca) + Fz * sa, My };
}

/** The elevator that zeroes the pitching moment at alpha (secant; clamped to the stops), or NaN if it cannot. */
export function trimElevator(cls: WingClass, rho: number, a: number, V: number, alpha: number, flap: number, extra?: ExtraLoad, guess = 0): number {
  let e0 = Math.max(-1, Math.min(1, guess)), m0 = liftDragAt(cls, rho, a, V, alpha, e0, flap, extra).My;
  let e1 = e0 + 0.05, m1 = liftDragAt(cls, rho, a, V, alpha, e1, flap, extra).My;
  for (let i = 0; i < 30; i++) {
    if (Math.abs(m1 - m0) < 1e-12) break;
    const e2 = e1 - (m1 * (e1 - e0)) / (m1 - m0);
    e0 = e1; m0 = m1;
    e1 = Math.max(-1.5, Math.min(1.5, e2));
    m1 = liftDragAt(cls, rho, a, V, alpha, e1, flap, extra).My;
    if (Math.abs(e1 - e0) < 1e-7) break;
  }
  return Math.abs(e1) <= 1 + 1e-9 ? e1 : NaN;
}

/**
 * Trim for lift L (N) at speed V: alpha and elevator with no pitching
 * moment, wings level (Newton on alpha, the elevator solved inside). `ok`
 * false when no alpha up to the stall gives the lift, or the elevator runs
 * out.
 */
export function trimFor(cls: WingClass, rho: number, a: number, V: number, L: number, flap: number, extra?: ExtraLoad, guess?: { alpha: number; elev: number }): TrimPoint {
  const q = 0.5 * rho * V * V, S = cls.sref;
  let al = guess?.alpha ?? 0.05, el = guess?.elev ?? 0;
  const at = (x: number) => {
    const e = trimElevator(cls, rho, a, V, x, flap, extra, el);
    const ee = Number.isFinite(e) ? e : Math.max(-1, Math.min(1, el));
    const r = liftDragAt(cls, rho, a, V, x, ee, flap, extra);
    return { e: ee, ok: Number.isFinite(e), ...r };
  };
  let cur = at(al);
  for (let i = 0; i < 25; i++) {
    const h = 1e-4;
    const nx = at(al + h);
    const dL = (nx.L - cur.L) / h;
    if (!(dL > 1e-6)) break; // past the stall: lift no longer rises
    let step = (L - cur.L) / dL;
    step = Math.max(-0.05, Math.min(0.05, step));
    al += step;
    el = cur.e;
    cur = at(al);
    if (Math.abs(step) < 1e-8) break;
  }
  const ok = cur.ok && Math.abs(cur.L - L) <= Math.max(1, 1e-4 * Math.abs(L));
  return { alpha: al, elev: cur.e, L: cur.L, D: cur.D, CL: q > 0 ? cur.L / (q * S) : 0, CD: q > 0 ? cur.D / (q * S) : 0, My: cur.My, ok };
}

// =====================================================================
// 5. The trimmed polar: CLmax and best lift over drag
// =====================================================================

export interface Polar {
  /** Trimmed CLmax, and alpha there. */
  clMax: number;
  alphaMax: number;
  /** Best L/D and its CL. */
  ldMax: number;
  clBest: number;
  /** CL and CD samples (attached range, rising CL), for drag at any CL. */
  cl: number[];
  cd: number[];
}

const POLARS = new Map<string, Polar>();

/**
 * Her trimmed polar (no thrust), at Mach `mach` (rounded to 0.05) and flap
 * notch: alpha swept from -4 deg up past the stall, the elevator trimming
 * at each, at a reference speed with density chosen to keep Mach and q.
 */
export function polarOf(cls: WingClass, flap: number, mach: number): Polar {
  const mk = Math.max(0.05, Math.round(mach * 20) / 20);
  const key = `${cls.id}|${flap}|${mk}`;
  const hit = POLARS.get(key);
  if (hit) return hit;
  const a = 300, V = mk * a, rho = 1;
  const q = 0.5 * rho * V * V, S = cls.sref;
  const cl: number[] = [], cd: number[] = [];
  let clMax = -Infinity, alphaMax = 0, ldMax = 0, clBest = 0, guess = 0;
  for (let deg = -4; deg <= 30; deg += 0.05) {
    const al = deg * D;
    const e = trimElevator(cls, rho, a, V, al, flap, undefined, guess);
    if (!Number.isFinite(e)) continue;
    guess = e;
    const r = liftDragAt(cls, rho, a, V, al, e, flap);
    const CL = r.L / (q * S), CD = r.D / (q * S);
    if (CL > clMax) { clMax = CL; alphaMax = al; }
    else if (CL < clMax - 0.05) break; // well past the peak
    if (!cl.length || CL > cl[cl.length - 1]) { cl.push(CL); cd.push(CD); }
    if (CL > 0 && CL / CD > ldMax) { ldMax = CL / CD; clBest = CL; }
  }
  const p: Polar = { clMax, alphaMax, ldMax, clBest, cl, cd };
  POLARS.set(key, p);
  return p;
}

/** Trimmed drag coefficient at a lift coefficient (interpolated on the polar; past its top: the top's). */
export function dragAtCL(p: Polar, CL: number): number {
  const { cl, cd } = p;
  if (CL <= cl[0]) return cd[0];
  let lo = 0, hi = cl.length - 1;
  if (CL >= cl[hi]) return cd[hi];
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cl[m] <= CL) lo = m; else hi = m; }
  const f = (CL - cl[lo]) / (cl[hi] - cl[lo]);
  return cd[lo] + f * (cd[hi] - cd[lo]);
}

/** The deepest flap notch. */
export const fullFlap = (cls: WingClass) => cls.flaps.deg.length - 1;

/** Stall speed, m/s: sqrt(2 W / (rho S CLmax)) with the trimmed CLmax at low Mach. */
export function stallSpeed(cls: WingClass, flap: number, rho: number, weight: number): number {
  const p = polarOf(cls, flap, 0.2);
  return Math.sqrt((2 * weight) / (Math.max(1e-30, rho) * cls.sref * p.clMax));
}

/** The speed of best lift over drag, m/s, at low Mach. */
export function bestGlideSpeed(cls: WingClass, rho: number, weight: number): number {
  const p = polarOf(cls, 0, 0.3);
  return Math.sqrt((2 * weight) / (Math.max(1e-30, rho) * cls.sref * p.clBest));
}

// =====================================================================
// 6. A world's gravity and air, as she meets them
// =====================================================================

/** Gravity felt at the equator at height h, net of the spin, m/s^2 (tidally locked bodies: spin neglected, it is tiny). */
export function localG(def: BodyDef, h: number): number {
  const r = def.radius + h;
  const w = def.dayHours ? (2 * Math.PI) / (Math.abs(def.dayHours) * 3600) : 0;
  return def.mu / (r * r) - w * w * r;
}

/** One flight level as she meets it. */
export interface Level {
  /** Height over the mean radius (a giant: over the 1 bar level), m. */
  h: number;
  /** Pressure, Pa; temperature, K; density, kg/m^3; sound speed, m/s; gravity, m/s^2. */
  p: number;
  T: number;
  rho: number;
  a: number;
  g: number;
  /** Stall speeds clean and with full flaps, m/s; speed of best L/D, m/s. */
  stallClean: number;
  stallFlaps: number;
  bestLD: number;
  /** Load in level flight, Earth g. */
  gLevel: number;
  /** Filled by the engine (sim/airbreather.ts): hover thrust over weight, top speed (m/s, 0 if she cannot hold level flight). */
  hoverTW: number;
  top: number;
  /** Within the rules: flaps stall under the limits, her hull's rating, the inlet's temperature, her structure. */
  ok: boolean;
}

/** Envelope rules (docs/wings.md 3.4). */
export const ENVELOPE = {
  /** Flaps stall no more than this, m/s, and no more than this share of the speed of sound. */
  stallMax: 90,
  stallMach: 0.5,
  /** Vertical take-off needs hover thrust over weight of at least this (the Lighter's lift-off rule). */
  hoverTW: 1.3,
  /** Levels sampled. */
  samples: 160,
};

export interface Envelope {
  body: string;
  /** No air at all: null figures. */
  air: boolean;
  levels: Level[];
  /** The flyable band (heights), or null. */
  band: [number, number] | null;
  /** The level quoted: the ground if she can fly there, else (no ground, or a ground too hot or crushing) the flyable level with the most hover thrust; else the 1 bar level. */
  ref: Level | null;
  /** Hover thrust over weight at the reference level. */
  hoverTW: number;
  flyable: boolean;
  /** Vertical take-off and landing at the reference level. */
  hover: boolean;
  /** Highest level where she can hold level flight, m (NaN: none). */
  ceiling: number;
  /** Why not, with the number (null when flyable). */
  refusal: string | null;
}

/** Engine figures at a level, from sim/airbreather.ts (set there, so wing.ts needs no engine). */
export type EngineFigures = (cls: WingClass, air: Air, lv: Level, weight: number) => { hoverTW: number; top: number };
let engineFigures: EngineFigures | null = null;
export function setEngineFigures(f: EngineFigures): void { engineFigures = f; }

const ENVELOPES = new Map<string, Envelope>();

/**
 * Her flight envelope on a world (docs/wings.md 3.4), from its air record,
 * gravity and spin only: levels sampled by pressure from her hull's rating
 * (or the ground) up to a thousandth of it, each with stall, best-glide,
 * hover and top speeds; the flyable band; the reference level; whether she
 * can hover there; the ceiling; and a refusal with the number when no level
 * will do. Memoised per body and class.
 */
export function wingEnvelope(def: BodyDef, cls: WingClass = GIG, mass = cls.mass): Envelope {
  const key = `${def.id}|${def.radius}|${def.mu}|${cls.id}|${mass}`;
  const hit = ENVELOPES.get(key);
  if (hit) return hit;
  const air = airOf(def);
  if (!air) {
    const e: Envelope = { body: def.name, air: false, levels: [], band: null, ref: null, hoverTW: 0, flyable: false, hover: false, ceiling: NaN, refusal: `${def.name}: no air to fly in` };
    ENVELOPES.set(key, e);
    return e;
  }
  const levels: Level[] = [];
  const tableTop = air.h0 + (air.lnRho.length - 1) * air.dh;
  // From the ground (or, with no ground, the hull's collapse pressure's height) up to 1/1000 of the start's pressure.
  const hBottom = air.bottomless ? heightOfPressure(air, cls.crushBar * 1e5) : 0;
  const h0 = Number.isFinite(hBottom) ? hBottom : air.h0;
  const pTop = pressure(air, h0) / 1000;
  let h1 = heightOfPressure(air, pTop);
  if (!Number.isFinite(h1)) h1 = Math.min(tableTop, h0 + 100e3);
  for (let i = 0; i <= ENVELOPE.samples; i++) {
    const h = h0 + ((h1 - h0) * i) / ENVELOPE.samples;
    const p = pressure(air, h), T = temperature(air, h), rho = density(air, h), a = soundSpeed(air, h);
    const g = Math.max(0, localG(def, h)), W = mass * g;
    const lv: Level = {
      h, p, T, rho, a, g,
      stallClean: stallSpeed(cls, 0, rho, W), stallFlaps: stallSpeed(cls, fullFlap(cls), rho, W), bestLD: bestGlideSpeed(cls, rho, W),
      gLevel: g / G0, hoverTW: 0, top: 0, ok: false,
    };
    if (engineFigures) Object.assign(lv, engineFigures(cls, air, lv, W));
    lv.ok = lv.stallFlaps <= ENVELOPE.stallMax && lv.stallFlaps <= ENVELOPE.stallMach * a && p <= cls.crushBar * 1e5 * (1 + 1e-9) && T <= cls.engine.maxAirT && lv.gLevel <= cls.limit[0];
    levels.push(lv);
  }
  const okL = levels.filter((l) => l.ok);
  const band: [number, number] | null = okL.length ? [okL[0].h, okL[okL.length - 1].h] : null;
  let ref: Level;
  if (!air.bottomless && levels[0].ok) ref = levels[0];
  else if (okL.length) ref = okL.reduce((b, l) => (l.hoverTW > b.hoverTW ? l : b), okL[0]);
  else ref = levels.reduce((b, l) => (Math.abs(l.p - 1e5) < Math.abs(b.p - 1e5) ? l : b), levels[0]);
  const flying = levels.filter((l) => l.top > l.stallClean);
  const ceiling = flying.length ? Math.max(...flying.map((l) => l.h)) : NaN;
  const flyable = !!band;
  const hover = flyable && ref.ok && ref.hoverTW >= ENVELOPE.hoverTW;
  let refusal: string | null = null;
  if (!flyable) {
    const best = levels.reduce((b, l) => (l.stallFlaps < b.stallFlaps ? l : b), levels[0]);
    const where = air.bottomless ? ` at ${(best.p / 1e5).toFixed(1)} bar` : best.h > 1 ? ` at ${(best.h / 1e3).toFixed(0)} km` : '';
    if (best.T > cls.engine.maxAirT && best.stallFlaps <= ENVELOPE.stallMax) refusal = `${def.name}: air too hot for her inlets, ${best.T.toFixed(0)} K${where}`;
    else if (best.gLevel > cls.limit[0]) refusal = `${def.name}: ${best.gLevel.toFixed(1)} g, past her wings' ${cls.limit[0]} g limit`;
    else refusal = `${def.name}: air too thin, stall ${best.stallFlaps.toFixed(0)} m/s (Mach ${(best.stallFlaps / best.a).toFixed(1)})${where}`;
  }
  const e: Envelope = { body: def.name, air: true, levels, band, ref, hoverTW: ref.hoverTW, flyable, hover, ceiling, refusal };
  ENVELOPES.set(key, e);
  return e;
}

/** The level nearest height h in an envelope. */
export const levelAt = (e: Envelope, h: number): Level | null => (e.levels.length ? e.levels.reduce((b, l) => (Math.abs(l.h - h) < Math.abs(b.h - h) ? l : b), e.levels[0]) : null);

/** Can she fly here? null if so, else the reason with its number. */
export const wingRefusal = (def: BodyDef, cls: WingClass = GIG): string | null => wingEnvelope(def, cls).refusal;
