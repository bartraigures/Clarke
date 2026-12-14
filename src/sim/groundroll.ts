// Winged flight on the ground (docs/wings.md stage W3, 4.6): wheels, the
// touchdown rule, brakes and nose-wheel steering. Pure, DOM-free.
//
// The wheels are springs and dampers at their contact points, stepped with
// the rest of her state in sim/wingflight.ts's RK4 on its fixed 1/32 s grid
// (the legs' natural frequency, about 8 rad/s, and the tyres' friction
// slopes are well inside what RK4 takes at that step), so take-off,
// touchdown, the bounce, rotation on the mains and a wing dropping onto the
// ground come out of the same physics as flight, at any warp alike.
//
// Each wheel: a leg whose compression d (the contact point's depth under the
// ground along the local up) gives N = k d + c d' (never pulling); friction
// in the tyre's plane: rolling resistance (by the ground's material) and the
// brakes along the wheel, side grip across it, held inside the friction
// circle mu N, all smoothed through zero (tanh) so a parked craft does not
// chatter. The nose wheel steers with the rudder pedals, a lot at walking
// pace and little at speed.
//
// The ground under each wheel is read once a step (radius, the local up and
// its material, from the WingCtx's surface): within a step the ground is a
// plane at each wheel, as the physics' ground is on a strip or a base's
// apron anyway.
//
// Touchdown (judgeWheels): when the first wheel meets the ground after she
// has been off it a while: sink rate, drift across her wheels, pitch and
// bank, in the spirit of the landers' rule (surface.ts TOUCHDOWN) with an
// aircraft's numbers (docs/wings.md 4.6): gentle within them, hard (damage)
// up to twice, a crash past that. Anything but a wheel touching (a wingtip,
// the tail, the nose, her belly with the gear up) is a crash at any speed
// above a crawl. Water or molten rock under her: lost.
import { vec3, type Vec3 } from './kepler';
import { qrotate, type Quat } from './quat';
import type { Material } from './worldground';
import { GRIP } from './rover';

const D = Math.PI / 180;
const G0 = 9.80665;

export interface Wheel {
  name: string;
  /** Contact point with the leg at full stretch, her body axes (x forward, y left, z up), m. */
  p: Vec3;
  /** Share of her weight it carries standing level (sets its spring). */
  share: number;
  steer: boolean;
  brake: boolean;
}

/**
 * A point of her hull that is not a wheel (body axes): if it meets the
 * ground it slides on it (a stiff skid with a scraping friction) and she
 * is damaged by the blow, or wrecked if it was hard or fast enough.
 */
export interface StrikePoint {
  name: string;
  p: Vec3;
  /** A wingtip digging in at speed cartwheels her; the belly, tail and nose scrape. */
  kind: 'tip' | 'tail' | 'nose' | 'belly';
}

export interface GearSpec {
  wheels: Wheel[];
  /** The legs' sag standing level at her gross mass under 1 Earth g, m (sets the springs: k = share m g0 / sag). */
  sag: number;
  /** Damping ratio of each leg. */
  zeta: number;
  /** Travel before a leg bottoms out on its stops (damage; hard enough, it breaks), m. */
  stroke: number;
  /** Nose-wheel steering: the most at walking pace, rad; the speed at which it has halved, m/s. */
  steerMax: number;
  steerHalf: number;
  /** Brakes: their friction as a share of the tyre's grip. */
  brake: number;
  /** Speeds over which friction rises from nothing to its full value (tanh), m/s: along the wheel and across it. */
  slipLong: number;
  slipSide: number;
  /** Time for the gear to swing down or up, s. */
  swing: number;
  /** Points of her hull that may meet the ground (her belly first with the gear up). */
  strike: StrikePoint[];
  /** Hull points as skids: sag under half her weight at 1 Earth g, m; sliding friction. */
  skidSag: number;
  skidMu: number;
  /** The touchdown rule (docs/wings.md 4.6): gentle within these; hard up to twice; a crash past that. */
  rule: { sink: number; side: number; pitchMin: number; pitchMax: number; bank: number };
}

/**
 * The gig's gear (render/ships/gig.ts GEAR: nose wheel 4.1 m ahead of her
 * centre of mass, mains 1.2 m behind it and 2.4 m out; wheels touching at
 * her gearHeight below it). Strike points from the model's skin: the nose
 * (6.7 m ahead), the trailing edge on the centre line (9.5 m behind, 0.3 m
 * up: about 19 deg of pitch on the mains; she rotates late, as tailless wings do, the mains being close behind her centre of mass), the wingtips (13 m out, 0.7 m up:
 * about 17 deg of bank), the belly's deepest point.
 */
export const GIG_GEAR: GearSpec = {
  wheels: [
    { name: 'nose', p: vec3(4.1, 0, -2.6), share: 1.2 / 5.3, steer: true, brake: false },
    { name: 'left main', p: vec3(-1.2, 2.4, -2.6), share: (4.1 / 5.3) / 2, steer: false, brake: true },
    { name: 'right main', p: vec3(-1.2, -2.4, -2.6), share: (4.1 / 5.3) / 2, steer: false, brake: true },
  ],
  sag: 0.1,
  zeta: 0.6,
  stroke: 0.6,
  steerMax: 55 * D,
  steerHalf: 6,
  brake: 0.7,
  slipLong: 0.25,
  slipSide: 0.25,
  swing: 6,
  strike: [
    { name: 'nose', p: vec3(6.7, 0, 0.1), kind: 'nose' },
    { name: 'tail', p: vec3(-9.5, 0, 0.29), kind: 'tail' },
    { name: 'left wingtip', p: vec3(-6.7, 13, 0.68), kind: 'tip' },
    { name: 'right wingtip', p: vec3(-6.7, -13, 0.68), kind: 'tip' },
    { name: 'belly', p: vec3(-1.4, 0, -0.95), kind: 'belly' },
    { name: 'belly', p: vec3(3.5, 0, -0.5), kind: 'belly' },
    { name: 'belly', p: vec3(-5.5, 0, -0.5), kind: 'belly' },
  ],
  skidSag: 0.05,
  skidMu: 0.5,
  // Pitch: up to 1.5 deg short of her tail touching on the mains (tailStrike: about 19 deg; a flying wing comes in nose high, about 16 deg at 1.3 times the stall).
  rule: { sink: 3, side: 3, pitchMin: -2 * D, pitchMax: 16.7 * D, bank: 5 * D },
};

/** The pitch (rad) at which her tail meets the ground standing on her main wheels. */
export function tailStrike(g: GearSpec): number {
  const tail = g.strike.find((k) => k.kind === 'tail');
  const main = g.wheels.find((w) => !w.steer);
  if (!tail || !main) return Math.PI / 2;
  return Math.atan2(tail.p.z - main.p.z, main.p.x - tail.p.x);
}

export const GEAR_SPECS: Record<string, GearSpec> = { gig: GIG_GEAR };

/** What a wheel stands on. 'paved': a strip, a base's apron or a float's deck. */
export type Footing = Material | 'paved';

/** The ground under a point, as the wheels need it. */
export interface SurfaceHere {
  /** Ground radius under the point (from the body's centre), m. */
  radius: number;
  footing: Footing;
  /** On a strip, an apron or a deck (smooth: no rough-ground rule). */
  smooth: boolean;
  /** Not a place to come down at all (a float's frame off its decks: the world itself), and why; else null. */
  refuse?: string | null;
}

/** Tyres on each footing: grip and rolling resistance (big low-pressure tyres off the strip; the rover's table for loose ground). */
export function tyre(f: Footing): { mu: number; crr: number } | null {
  if (f === 'paved') return { mu: 0.75, crr: 0.015 };
  const g = GRIP[f];
  if (!g) return null;
  // Aircraft tyres roll more easily than a rover's mesh wheels on hard ground; on loose ground they sink much the same.
  return { mu: g.mu, crr: f === 'rock' || f === 'ice' || f === 'lava' ? 0.03 : g.crr };
}

/** Per step: the ground under each wheel (when the gear is down) and each hull point, read where they are at the step's start. */
export interface WheelGround {
  /** Contact points: the wheels first (if down), then the hull's skids. */
  pts: { p: Vec3; wheel: Wheel | null; skid: StrikePoint | null }[];
  R: number[];
  n: Vec3[];
  mu: number[];
  crr: number[];
  footing: Footing[];
  smooth: boolean[];
  refuse: (string | null | undefined)[];
  /** The ground's turning (system axes): its velocity at a point is w x r. */
  gw: Vec3;
  /** Steering angle now, rad (positive: nose wheel to her right, as rudder right). */
  steer: number;
  /** Brakes 0..1. */
  brake: number;
}

/** The nose wheel's steering angle for a pedal (-1..1, right positive) at a ground speed. */
export function steerAngle(g: GearSpec, pedal: number, speed: number): number {
  return Math.max(-1, Math.min(1, pedal)) * g.steerMax / (1 + (speed / g.steerHalf) ** 2);
}

const dotv = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const crs = (a: Vec3, b: Vec3, o: Vec3 = vec3()) => {
  const x = a.y * b.z - a.z * b.y, y = a.z * b.x - a.x * b.z, z = a.x * b.y - a.y * b.x;
  o.x = x; o.y = y; o.z = z;
  return o;
};

/** The ground under each contact point now (once a step); wheels only with the gear fully down. */
export function wheelGround(g: GearSpec, wheels: boolean, r: Vec3, q: Quat, t: number, surface: (p: Vec3, t: number) => SurfaceHere, gw: Vec3, steer: number, brake: number): WheelGround {
  const out: WheelGround = { pts: [], R: [], n: [], mu: [], crr: [], footing: [], smooth: [], refuse: [], gw, steer, brake };
  const p = vec3();
  const add = (bp: Vec3, wheel: Wheel | null, skid: StrikePoint | null) => {
    qrotate(q, bp, p);
    const at = vec3(r.x + p.x, r.y + p.y, r.z + p.z);
    const s = surface(at, t);
    const m = Math.hypot(at.x, at.y, at.z) || 1;
    out.pts.push({ p: bp, wheel, skid });
    out.R.push(s.radius);
    out.n.push(vec3(at.x / m, at.y / m, at.z / m));
    const ty = tyre(s.footing) ?? { mu: 0.3, crr: 0.5 }; // in liquid: the touchdown has lost her; the drag of it until then
    out.mu.push(skid ? g.skidMu : ty.mu);
    out.crr.push(skid ? g.skidMu : ty.crr);
    out.footing.push(s.footing);
    out.smooth.push(s.smooth);
    out.refuse.push(s.refuse);
  };
  if (wheels) for (const w of g.wheels) add(w.p, w, null);
  for (const k of g.strike) add(k.p, null, k);
  return out;
}

const pS = vec3(), wS = vec3(), vw = vec3(), fw = vec3(), sw = vec3(), Fi = vec3(), tq = vec3(), qc: Quat = [0, 0, 0, 1];

/** What wheelLoads found: wheels touching, the deepest wheel's compression (m), and each contact point's depth and speed into the ground (m, m/s; depth <= 0: clear). */
export interface Contacts {
  touching: number;
  deepest: number;
  depth: number[];
  into: number[];
}

/**
 * The ground's force and moment at a state (system-axes force, body-axes
 * moment about her centre of mass), added into F and M; mass: hers now.
 * Wheels: legs with tyres. Hull points: stiff skids that scrape.
 */
export function wheelLoads(g: GearSpec, wg: WheelGround, mass: number, r: Vec3, v: Vec3, q: Quat, w: Vec3, F: Vec3, M: Vec3, out?: Contacts): Contacts | undefined {
  let touching = 0, deepest = 0;
  qc[0] = -q[0]; qc[1] = -q[1]; qc[2] = -q[2]; qc[3] = q[3];
  qrotate(q, w, wS); // body rates in system axes
  for (let i = 0; i < wg.pts.length; i++) {
    const pt = wg.pts[i], wh = pt.wheel;
    qrotate(q, pt.p, pS);
    const ax = r.x + pS.x, ay = r.y + pS.y, az = r.z + pS.z;
    const n = wg.n[i];
    const d = wg.R[i] - (ax * n.x + ay * n.y + az * n.z); // depth under the ground's plane
    if (out) out.depth[i] = d;
    if (d <= 0) { if (out) out.into[i] = 0; continue; }
    if (wh) {
      touching++;
      if (d > deepest) deepest = d;
    }
    // The contact point's velocity against the turning ground.
    crs(wS, pS, vw);
    vw.x += v.x - (wg.gw.y * az - wg.gw.z * ay);
    vw.y += v.y - (wg.gw.z * ax - wg.gw.x * az);
    vw.z += v.z - (wg.gw.x * ay - wg.gw.y * ax);
    const share = wh ? wh.share : 0.5;
    const k = (share * mass * G0) / (wh ? g.sag : g.skidSag);
    const c = 2 * (wh ? g.zeta : 0.9) * Math.sqrt(k * share * mass);
    const vn = dotv(vw, n);
    if (out) out.into[i] = -vn;
    // Past its travel a leg is on its stops: ten times as stiff (bottoming out is judged after the step).
    const N = Math.max(0, k * d + (wh && d > g.stroke ? 9 * k * (d - g.stroke) : 0) - c * vn);
    // The wheel's heading in the ground's plane (the nose wheel turned by the steering; a skid: along her nose).
    const st = wh?.steer ? wg.steer : 0;
    qrotate(q, vec3(Math.cos(st), -Math.sin(st), 0), fw);
    const fn = dotv(fw, n);
    fw.x -= fn * n.x; fw.y -= fn * n.y; fw.z -= fn * n.z;
    const fm = Math.hypot(fw.x, fw.y, fw.z) || 1;
    fw.x /= fm; fw.y /= fm; fw.z /= fm;
    crs(n, fw, sw); // across the wheel (to her left)
    const vl = dotv(vw, fw), vs = dotv(vw, sw);
    const mu = wg.mu[i];
    let fl = -(wg.crr[i] + (wh?.brake ? wg.brake * g.brake * mu : 0)) * N * Math.tanh(vl / g.slipLong);
    let fs = -mu * N * Math.tanh(vs / g.slipSide);
    const lim = mu * N, tot = Math.hypot(fl, fs);
    if (tot > lim && tot > 0) { fl *= lim / tot; fs *= lim / tot; }
    Fi.x = N * n.x + fl * fw.x + fs * sw.x;
    Fi.y = N * n.y + fl * fw.y + fs * sw.y;
    Fi.z = N * n.z + fl * fw.z + fs * sw.z;
    F.x += Fi.x; F.y += Fi.y; F.z += Fi.z;
    crs(pS, Fi, tq);
    qrotate(qc, tq, tq);
    M.x += tq.x; M.y += tq.y; M.z += tq.z;
  }
  if (out) { out.touching = touching; out.deepest = deepest; }
  return out;
}

/**
 * A hull point meeting the ground (a scrape): the blow's speed into the
 * ground and her speed along it. A wingtip digging in at speed cartwheels
 * her; any point struck hard is a crash; otherwise damage by the blow.
 */
export function judgeScrape(k: StrikePoint, into: number, along: number, gearDown: boolean, t: number, fig: { sink: number; side: number; pitch: number; bank: number }): WingTouch {
  const base = { ...fig, t };
  if (into > 4) return { ...base, kind: 'crash', damage: 1, reason: `her ${k.name} struck the ground at ${into.toFixed(1)} m/s` };
  if (k.kind === 'tip' && along > 30) return { ...base, kind: 'crash', damage: 1, reason: `her ${k.name} dug in at ${along.toFixed(0)} m/s and she cartwheeled` };
  if (k.kind === 'belly' && !gearDown) {
    return { ...base, kind: 'hard', damage: Math.min(0.8, 0.3 + 0.1 * into + 0.002 * along), reason: `a belly landing with the gear up at ${along.toFixed(0)} m/s: she slid to a stop, badly scraped` };
  }
  const dmg = k.kind === 'tip' ? 0.1 + 0.05 * into : 0.03 + 0.05 * into;
  return { ...base, kind: 'hard', damage: Math.min(0.5, dmg + 0.001 * along), reason: `her ${k.name} scraped the ground at ${along.toFixed(0)} m/s` };
}

/** Her motion as the first wheel meets the ground. */
export interface WheelContact {
  /** Sink rate (into the ground), m/s; drift across her wheels, m/s; speed along the ground, m/s. */
  sink: number;
  side: number;
  along: number;
  /** Pitch (nose up positive) and bank, rad. */
  pitch: number;
  bank: number;
  footing: Footing;
  smooth: boolean;
  refuse?: string | null;
}

export interface WingTouch {
  kind: 'gentle' | 'hard' | 'crash';
  /** Hull lost, 0..1. */
  damage: number;
  reason: string;
  sink: number;
  side: number;
  pitch: number;
  bank: number;
  t: number;
}

/** Rolling fast off any strip, apron or deck: over this, rock or a slope is rough going (a hard landing at best). */
export const ROUGH = { speed: 20 };

/**
 * The touchdown rule (docs/wings.md 4.6): gentle with sink <= 3 m/s, drift
 * <= 3 m/s across the wheels, pitch -2..+12 deg and bank <= 5 deg; hard
 * (damage growing with the worst excess) up to twice those; a crash past
 * them. Liquid or molten ground: lost (judgeScrape judges a belly landing).
 * Off strips, aprons and decks, a fast rolling touchdown on rock is hard.
 */
export function judgeWheels(g: GearSpec, c: WheelContact, t: number): WingTouch {
  const base = { sink: c.sink, side: c.side, pitch: c.pitch, bank: c.bank, t };
  const crash = (reason: string): WingTouch => ({ ...base, kind: 'crash', damage: 1, reason });
  if (c.refuse) return crash(c.refuse);
  if (c.footing === 'water' || c.footing === 'sea') return crash('came down in liquid');
  if (c.footing === 'lava') return crash('came down on molten rock');
  const R = g.rule;
  const pitchOver = c.pitch > R.pitchMax ? (c.pitch - R.pitchMax) / R.pitchMax : c.pitch < R.pitchMin ? (R.pitchMin - c.pitch) / -R.pitchMin : 0;
  const worst = Math.max(c.sink / R.sink, c.side / R.side, Math.abs(c.bank) / R.bank, 1 + pitchOver);
  const what = `${c.sink.toFixed(1)} m/s down, ${c.side.toFixed(1)} m/s across, pitch ${(c.pitch / D).toFixed(0)} deg, bank ${(c.bank / D).toFixed(0)} deg`;
  if (worst > 2) return crash(`struck the ground at ${what}`);
  const rough = !c.smooth && c.along > ROUGH.speed && c.footing === 'rock';
  if (worst > 1 || rough) {
    const damage = Math.min(0.6, 0.1 + 0.4 * Math.max(0, worst - 1) + (rough ? 0.1 : 0));
    return { ...base, kind: 'hard', damage, reason: `hard landing: ${what}${rough ? `, ${c.along.toFixed(0)} m/s over rough rock` : ''}` };
  }
  return { ...base, kind: 'gentle', damage: 0, reason: `down at ${c.sink.toFixed(1)} m/s` };
}

/** Speed (m/s) below which a craft on all her wheels, throttle closed, counts as stopped (she is then parked: status 'down'). */
export const STOPPED = 0.12;
