// The caloric air-breather (docs/wings.md 3.1-3.2): ducted fans driven by a
// turbine whose air is heated through a sealed exchanger by the caloric
// core. No combustion, so no oxygen: it works in any air whose gas can be
// heated (nitrogen, carbon dioxide, Earth-like air, hydrogen and helium),
// and it carries no reaction mass.
//
// The model, from the air record alone:
//   - a Brayton cycle: compressor ratio `pr` at efficiency etaC from the
//     inlet's total temperature (ram heating included), heat up to T4 (the
//     exchanger wall), turbine at etaT expanding by the same ratio. Shaft
//     efficiency = net work / heat. Warm air or ram heating leaves less room
//     under T4, so the efficiency falls;
//   - fans by momentum theory: fanEff P_shaft = T (V + vi), T = 2 rho A (V + vi) vi,
//     solved for the induced speed vi (V the inflow along the thrust axis,
//     taken as 0 when she sinks into her own jet: CHECK, vortex ring state
//     not modelled);
//   - a cap T <= capK rho A Vtip^2 with Vtip <= min(tip, tipMach a);
//   - the fans fade out between `fade` flight Mach numbers (inlet and fan
//     choke): the gig is subsonic;
//   - the caloric burned: heat / CALORIC_ENERGY.
import type { Air } from './aero';
import { setEngineFigures, polarOf, dragAtCL, type AirBreatherSpec, type Level, type WingClass } from './wing';
import type { Vec3 } from './kepler';

/**
 * Energy released by a kilogram of caloric, J (sim/trade.ts: 2% of the
 * propellant drives a 10,000 km/s exhaust, so 1 kg of caloric gives the
 * kinetic energy of 50 kg at 1e7 m/s: 0.5 x 50 x 1e14 = 2.5e15 J).
 */
export const CALORIC_ENERGY = 2.5e15;

/** Shaft efficiency of the cycle in this gas, from the inlet's static temperature T (K) and flight Mach M. */
export function shaftEfficiency(e: AirBreatherSpec, gamma: number, T: number, M = 0): number {
  const k = (gamma - 1) / gamma;
  const T1 = T * (1 + 0.5 * (gamma - 1) * M * M);
  const tau = Math.pow(e.pr, k);
  const T2 = T1 * (1 + (tau - 1) / e.etaC);
  if (!(T2 < e.T4)) return 0;
  const T5 = e.T4 * (1 - e.etaT * (1 - 1 / tau));
  const net = e.T4 - T5 - (T2 - T1);
  return Math.max(0, net / (e.T4 - T2));
}

/** What the fans give at one instant. */
export interface FanOut {
  /** Thrust, N, along the nacelles' axis. */
  thrust: number;
  /** Heat into the air, W; shaft power, W; caloric burned, kg/s. */
  heat: number;
  shaft: number;
  caloric: number;
  /** Induced speed through the ducts, m/s. */
  vi: number;
  /** The tip-speed cap bound; the Mach fade's share (1: none). */
  capped: boolean;
  fade: number;
  /**
   * Air through the ducts, kg/s (rho A (V + vi), 0 when the fans give no
   * thrust). Air met across the ducts' axis has to be turned through them
   * and leaves with none of that cross speed: a ram (momentum) drag of
   * mdot times the cross speed, which wingflight.ts applies (the lift
   * fans' braking in a transition).
   */
  mdot: number;
}

export const newFanOut = (): FanOut => ({ thrust: 0, heat: 0, shaft: 0, caloric: 0, vi: 0, capped: false, fade: 1, mdot: 0 });

/**
 * The fans at a throttle (0..1): rho, T, a the air here; gamma its gas;
 * Vin her inflow speed along the thrust axis, m/s; M her flight Mach.
 */
export function fanThrust(e: AirBreatherSpec, gamma: number, rho: number, T: number, a: number, Vin: number, M: number, throttle: number, out: FanOut = newFanOut()): FanOut {
  const th = Math.max(0, Math.min(1, throttle));
  out.heat = th * e.heat;
  out.caloric = out.heat / CALORIC_ENERGY;
  out.thrust = 0; out.vi = 0; out.capped = false; out.fade = 1; out.shaft = 0; out.mdot = 0;
  if (!(rho > 0) || th <= 0 || T > e.maxAirT) return out;
  out.shaft = shaftEfficiency(e, gamma, T, M) * out.heat;
  const P = e.fanEff * out.shaft;
  if (!(P > 0)) return out;
  const V = Math.max(0, Vin), k = 2 * rho * e.area;
  // Solve k (V + vi)^2 vi = P for vi >= 0 (monotone): Newton from above (both are upper bounds: k (V + vi)^2 vi >= k vi^3 and >= k V^2 vi).
  let vi = Math.min(Math.cbrt(P / k), P / (k * Math.max(V, 1e-6) ** 2));
  for (let i = 0; i < 60; i++) {
    const s = V + vi, f = k * s * s * vi - P, df = k * (s * s + 2 * s * vi);
    const nv = vi - f / df;
    if (!(nv > 0)) { vi /= 2; continue; }
    if (Math.abs(nv - vi) < 1e-9 * (1 + vi)) { vi = nv; break; }
    vi = nv;
  }
  let Tn = P / (V + vi);
  const tip = Math.min(e.tip, e.tipMach * a);
  const cap = e.capK * rho * e.area * tip * tip;
  if (Tn > cap) { Tn = cap; out.capped = true; }
  const [m0, m1] = e.fade;
  const fade = M <= m0 ? 1 : M >= m1 ? 0 : 1 - (M - m0) / (m1 - m0);
  out.fade = fade;
  out.thrust = Tn * fade;
  out.vi = vi;
  // (Capped, the uncapped vi is kept: a little more air than the cap's thrust would draw.)
  out.mdot = out.thrust > 0 ? rho * e.area * (V + vi) * fade : 0;
  return out;
}

/** The thrust axis in body axes for a nacelle tilt (0 forward, pi/2 straight up). */
export function thrustAxis(tilt: number, out: Vec3 = { x: 0, y: 0, z: 0 }): Vec3 {
  out.x = Math.cos(tilt); out.y = 0; out.z = Math.sin(tilt);
  return out;
}

/** The throttle that gives `want` N of thrust (bisection; 1 if even full throttle falls short). */
export function throttleFor(e: AirBreatherSpec, gamma: number, rho: number, T: number, a: number, Vin: number, M: number, want: number): number {
  if (want <= 0) return 0;
  const f = newFanOut();
  if (fanThrust(e, gamma, rho, T, a, Vin, M, 1, f).thrust <= want) return 1;
  let lo = 0, hi = 1;
  for (let i = 0; i < 40; i++) {
    const m = 0.5 * (lo + hi);
    if (fanThrust(e, gamma, rho, T, a, Vin, M, m, f).thrust < want) lo = m;
    else hi = m;
  }
  return 0.5 * (lo + hi);
}

const fS = newFanOut();

/** Hover thrust over weight and top level speed at a level (the envelope's engine figures). */
export function engineFigures(cls: WingClass, air: Air, lv: Level, weight: number): { hoverTW: number; top: number } {
  const e = cls.engine;
  if (!(weight > 0)) return { hoverTW: Infinity, top: 0 };
  const hoverTW = fanThrust(e, air.gamma, lv.rho, lv.T, lv.a, 0, 0, 1, fS).thrust / weight;
  // Top speed: the fastest level flight where full thrust (fans forward) meets the trimmed drag.
  let top = 0;
  const q = (V: number) => 0.5 * lv.rho * V * V;
  for (let V = Math.max(1, lv.stallClean * 1.05); V < 1.3 * lv.a; V += Math.max(0.5, lv.a / 400)) {
    const M = V / lv.a, CL = weight / (q(V) * cls.sref);
    const p = polarOf(cls, 0, M);
    if (CL > p.clMax) continue;
    const D = q(V) * cls.sref * dragAtCL(p, CL);
    const T = fanThrust(e, air.gamma, lv.rho, lv.T, lv.a, V, M, 1, fS).thrust;
    if (T >= D) top = V;
    else if (top > 0) break;
  }
  return { hoverTW, top };
}

setEngineFigures(engineFigures);
