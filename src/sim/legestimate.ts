// Cheap voyage estimates for other ships (docs/npcs.md, tier T1 records):
// where a ship that is not the player's is at any time, worked out
// analytically from a few stored conics, never stepped. Pure, DOM-free.
//
// Three kinds of voyage:
//  - economy: coasting on Kepler arcs. One Lambert solve per sphere of
//    influence crossed: out of the home body's sphere (a real escape conic in
//    its frame), across in the common parent's frame, into the destination's
//    sphere (a capture conic), and down. The cruise time is picked from a few
//    candidates around the Hohmann time by the least hyperbolic excess speed
//    (one centre-to-centre Lambert solve each). Burns are impulsive at the
//    joins; their delta-v is the estimate the fuel is reckoned from.
//  - fast: a torch flight at constant thrust, flip at the midpoint, between
//    the two ports as they move (a brachistochrone between moving ends; the
//    drive's push dwarfs gravity, which is left out).
//  - local: a powered hop between a station and the ground below, or between
//    two places on one world, flown round the world's centre (the direction
//    swung across, the height eased from one to the other, with a lofted arc
//    for a ground-to-ground hop). A station-to-ground hop leaves when the
//    station passes over the field.
// A port on the ground is joined to the long legs by a powered climb to (or
// descent from) a point a few tens of km straight above it.
//
// Every piece meets the next at the same place at the same time (a Lambert
// arc is nudged by a correction growing linearly through the leg to land
// exactly on its end point), so a record's position is continuous; the
// velocity jumps at the joins, which are the burns. Not planLeg's answer to
// the second: a real, flyable path, re-planned properly when a ship is flown
// near the player (stage N2).
import { elementsFromState, stateAt, vec3, type Elements, type Vec3 } from './kepler';
import type { Body } from './system';
import { pointFrame } from './surface';

/** A place ships sail from and to: a station, a field on the ground (a base), or a working site on the ground. */
export interface Port {
  id: string;
  name: string;
  kind: 'station' | 'surface' | 'site';
  /** The station's own body, or the world the field is on. */
  body: Body;
  /** On the ground: latitude, longitude (deg) and the ground's radius, m. */
  lat: number;
  lon: number;
  ground: number;
  /** Market site id (trade.ts), or null: nothing bought or sold there. */
  market: string | null;
  /** A base's landing pads: metres east and north of the port's point, and the pad's radius (stage N2 port tracks). */
  pads?: { east: number; north: number; radius: number }[];
}

export type VoyageMode = 'economy' | 'fast' | 'local';

/** A point a leg starts or ends at: a port (or a hover point straight above one on the ground), or a fixed offset from a body's centre. */
export interface Point {
  body: Body;
  port?: Port;
  /** Height above a ground port, m. */
  hover?: number;
  /** Offset from the body's centre, system axes (a point on its sphere of influence). */
  off?: Vec3;
}

export type Seg =
  | { k: 'arc'; t0: number; t1: number; frame: Body; el: Elements; mu: number; cor: Vec3; avoid?: Body[] }
  | { k: 'blend'; t0: number; t1: number; frame: Body; a: Point; b: Point; polar: boolean; hump: number; avoid?: Body[] };

/** What a voyage's timing needs, decided cheaply when it is scheduled; enough to build its path later. */
export interface Timing {
  mode: VoyageMode;
  depart: number;
  arrive: number;
  /** Delta-v estimate, m/s. */
  dv: number;
  /** Delta-v at the start and the end (the rest is mid-course), m/s: the drive burns for dv/accel at each. */
  dvOut: number;
  dvIn: number;
  /** The drive's acceleration on this voyage, m/s^2 (fast legs burn throughout). */
  accel: number;
  /** Economy: the frames of the legs, innermost out and back in, and the times of the joins (waypoints). */
  frames?: Body[];
  times?: number[];
  /** Economy: how many of the frames are spheres left on the way out (the common frame's index). */
  up?: number;
  /** Economy: the outbound and inbound excess-speed directions at the top level (unit). */
  uOut?: Vec3;
  uIn?: Vec3;
  /** True if the economy plan failed and the voyage is flown fast instead. */
  fallback?: boolean;
}

// ------------------------------------------------------------------ vectors

const add = (a: Vec3, b: Vec3, o = vec3()) => ((o.x = a.x + b.x), (o.y = a.y + b.y), (o.z = a.z + b.z), o);
const sub = (a: Vec3, b: Vec3, o = vec3()) => ((o.x = a.x - b.x), (o.y = a.y - b.y), (o.z = a.z - b.z), o);
const scale = (a: Vec3, s: number, o = vec3()) => ((o.x = a.x * s), (o.y = a.y * s), (o.z = a.z * s), o);
const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z);
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: Vec3, b: Vec3, o = vec3()) => {
  const x = a.y * b.z - a.z * b.y, y = a.z * b.x - a.x * b.z, z = a.x * b.y - a.y * b.x;
  o.x = x; o.y = y; o.z = z;
  return o;
};
const unitOf = (a: Vec3, o = vec3()) => scale(a, 1 / (len(a) || 1), o);

/** Smooth 0 to 1, flat at both ends: the share of the way covered at constant push, flipping at the midpoint. */
export const ease = (s: number) => (s <= 0 ? 0 : s >= 1 ? 1 : s < 0.5 ? 2 * s * s : 1 - 2 * (1 - s) * (1 - s));

// ------------------------------------------------------------------ Lambert, quickly

function stumpffC(z: number): number {
  if (z > 1e-6) return (1 - Math.cos(Math.sqrt(z))) / z;
  if (z < -1e-6) return (Math.cosh(Math.sqrt(-z)) - 1) / -z;
  return 0.5 - z / 24;
}
function stumpffS(z: number): number {
  if (z > 1e-6) { const q = Math.sqrt(z); return (q - Math.sin(q)) / (q * q * q); }
  if (z < -1e-6) { const q = Math.sqrt(-z); return (Math.sinh(q) - q) / (q * q * q); }
  return 1 / 6 - z / 120;
}

/**
 * Lambert's problem as lambert.ts solves it (universal variables, single
 * revolution, prograde about `normal`), with the root found by regula falsi
 * (Illinois) instead of a hundred bisections: a few times faster, which
 * matters for hundreds of ships. Each arc is nudged onto its end point
 * anyway (Seg.cor), so a last digit does not matter.
 */
export function quickLambert(r1: Vec3, r2: Vec3, dt: number, mu: number, normal: Vec3): { v1: Vec3; v2: Vec3 } | null {
  const R1 = len(r1), R2 = len(r2);
  const c = cross(r1, r2, vec3());
  const cosT = Math.max(-1, Math.min(1, dot(r1, r2) / (R1 * R2)));
  let theta = Math.acos(cosT);
  if (dot(c, normal) < 0) theta = 2 * Math.PI - theta;
  if (Math.abs(Math.sin(theta)) < 1e-4) return null;
  const A = Math.sin(theta) * Math.sqrt((R1 * R2) / (1 - Math.cos(theta)));
  const y = (z: number) => R1 + R2 + (A * (z * stumpffS(z) - 1)) / Math.sqrt(stumpffC(z));
  const target = Math.sqrt(mu) * dt;
  const F = (z: number) => {
    const yy = y(z);
    if (yy < 0) return -Infinity;
    return Math.pow(yy / stumpffC(z), 1.5) * stumpffS(z) + A * Math.sqrt(yy) - target;
  };
  let hi = 4 * Math.PI * Math.PI - 1e-6, Fhi = F(hi);
  if (!(Fhi > 0)) return null;
  let lo = -4, Flo = F(lo);
  for (let k = 0; k < 60 && Flo > 0; k++) Flo = F((lo *= 2));
  if (Flo > 0) return null;
  for (let k = 0; k < 80 && !Number.isFinite(Flo); k++) {
    const m = (lo + hi) / 2, Fm = F(m);
    if (Fm > 0) { hi = m; Fhi = Fm; } else { lo = m; Flo = Fm; }
  }
  let z = (lo + hi) / 2, side = 0;
  const tol = 1e-13 * target;
  for (let k = 0; k < 100; k++) {
    z = (lo * Fhi - hi * Flo) / (Fhi - Flo);
    if (!(z > lo && z < hi)) z = (lo + hi) / 2;
    const Fz = F(z);
    if (Math.abs(Fz) <= tol || hi - lo < 1e-15 * (1 + Math.abs(z))) break;
    if (Fz > 0) { hi = z; Fhi = Fz; if (side === 1) Flo /= 2; side = 1; }
    else { lo = z; Flo = Number.isFinite(Fz) ? Fz : Flo; if (side === -1) Fhi /= 2; side = -1; }
  }
  const yy = y(z);
  if (!(yy > 0)) return null;
  const f = 1 - yy / R1, g = A * Math.sqrt(yy / mu), gdot = 1 - yy / R2;
  return {
    v1: vec3((r2.x - f * r1.x) / g, (r2.y - f * r1.y) / g, (r2.z - f * r1.z) / g),
    v2: vec3((gdot * r2.x - r1.x) / g, (gdot * r2.y - r1.y) / g, (gdot * r2.z - r1.z) / g),
  };
}

// ------------------------------------------------------------------ where things are

const tp = vec3(), tv = vec3();

/** Position and velocity of body b relative to its ancestor `frame` (or b itself), at t. */
export function stateIn(b: Body, frame: Body, t: number, p = vec3(), v?: Vec3): Vec3 {
  p.x = p.y = p.z = 0;
  if (v) v.x = v.y = v.z = 0;
  for (let x: Body | null = b; x !== frame; x = x.parent) {
    if (!x || !x.parent || !x.def.elements) throw new Error(`${b.def.id} is not inside ${frame.def.id}`);
    stateAt(x.def.elements, x.orbitMu, t, tp, v ? tv : undefined);
    add(p, tp, p);
    if (v) add(v, tv, v);
  }
  return p;
}

/** The frame a port's ships manoeuvre in: the station's parent, or the world itself (or, for a rock too small to orbit, its parent). */
export function homeOf(port: Port): Body {
  let h = port.kind === 'station' ? port.body.parent! : port.body;
  while (h.parent && !(h.soi > 0)) h = h.parent;
  return h;
}

const isGround = (port: Port) => port.kind !== 'station';

/** The height of the hover point over a ground port, m: a low orbit's height, between 15 and 250 km. */
export const hoverHeight = (world: Body) => Math.min(250e3, Math.max(15e3, 0.08 * world.def.radius));

/** Where a point is relative to the frame `frame` (an ancestor of its body, or the body), at t; velocity too if asked. */
export function pointIn(P: Point, frame: Body, t: number, out = vec3(), vel?: Vec3): Vec3 {
  stateIn(P.body, frame, t, out, vel);
  if (P.port && isGround(P.port)) {
    const f = pointFrame(P.body, P.port.lat, P.port.lon, P.port.ground + (P.hover ?? 0), t);
    add(out, f.origin, out);
    if (vel) add(vel, f.vel, vel);
  }
  if (P.off) add(out, P.off, out);
  return out;
}

/** Common ancestor (or self) of two bodies. */
function commonFrame(a: Body, b: Body): Body {
  const up = new Set<Body>();
  for (let x: Body | null = a; x; x = x.parent) up.add(x);
  for (let x: Body | null = b; x; x = x.parent) if (up.has(x)) return x;
  throw new Error(`${a.def.id} and ${b.def.id} share no frame`);
}

/** How far out a ship leaves (or enters) a body's sphere of influence on these estimates, m. */
export const soiRadius = (b: Body) => Math.min(0.5 * b.soi, 60 * b.def.radius);

const hohmannTime = (r1: number, r2: number, mu: number) => Math.PI * Math.sqrt(((r1 + r2) / 2) ** 3 / mu);

/** Excess speeds at the two ends of a Hohmann transfer between radii r1 and r2. */
function hohmannVinf(r1: number, r2: number, mu: number): [number, number] {
  const s = r1 + r2;
  return [Math.abs(Math.sqrt(mu / r1) * (Math.sqrt((2 * r2) / s) - 1)), Math.abs(Math.sqrt(mu / r2) * (1 - Math.sqrt((2 * r1) / s)))];
}

/** A reference "prograde" normal for transfers in a frame: the orbit of the thing the leg starts from, or the ecliptic's. */
function normalOf(r: Vec3, v: Vec3): Vec3 {
  const n = cross(r, v, vec3());
  const l = len(n);
  return l > 0 ? scale(n, 1 / l, n) : vec3(0, 0, 1);
}

// ------------------------------------------------------------------ timing

export interface TimingOpts {
  mode: VoyageMode;
  /** Drive acceleration, m/s^2 (for fast legs, and the length of burns). */
  accel: number;
  /** Longest the voyage may take, s (the timetable's slot). */
  maxTof: number;
  /** For economy: a share (0..1) that nudges the choice among equally good cruise times; seeded. */
  pick?: number;
}

/** When a voyage leaves and arrives, and its delta-v: cheap, decided at scheduling. Never throws for sane ports. */
export function voyageTiming(a: Port, b: Port, tReady: number, o: TimingOpts): Timing {
  const HA = homeOf(a), HB = homeOf(b);
  if (o.mode === 'local' && HA === HB) return localTiming(a, b, HA, tReady, o);
  if (o.mode === 'economy') {
    const e = economyTiming(a, b, HA, HB, tReady, o);
    if (e) return e;
  }
  const f = fastTiming(a, b, HA, HB, tReady, o);
  if (o.mode === 'economy') f.fallback = true;
  return f;
}

/** Climb from the ground to the hover point (or down): time and delta-v, at the ship's push less the weight. */
function groundLeg(world: Body, accel: number): { time: number; dv: number } {
  const g = world.def.mu / world.def.radius ** 2;
  const h = hoverHeight(world);
  const net = Math.max(0.3 * accel, accel - g);
  const time = 2 * Math.sqrt(h / net);
  // The climb itself, and the speed of a low orbit to match on top.
  return { time, dv: net * time + g * time + Math.sqrt(world.def.mu / (world.def.radius + h)) };
}

const portRadius = (p: Port) => (p.kind === 'station' ? Math.abs(p.body.def.elements!.a) : p.ground);
const RAD = Math.PI / 180;
/** Angle round the world's centre between two ground ports, rad. */
const arcBetween = (a: Port, b: Port) => {
  const c = Math.sin(a.lat * RAD) * Math.sin(b.lat * RAD) + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.cos((a.lon - b.lon) * RAD);
  return Math.acos(Math.max(-1, Math.min(1, c)));
};

function localTiming(a: Port, b: Port, W: Body, tReady: number, o: TimingOpts): Timing {
  const R = W.def.radius, g = W.def.mu / R ** 2;
  // Heights: a station's orbit radius, the ground's radius.
  const ra = portRadius(a), rb = portRadius(b);
  const orbiting = a.kind === 'station' || b.kind === 'station';
  // Path length: the change of height and up to about a radian round the world (less once the station is overhead).
  const across = orbiting ? 0.6 * R : R * arcBetween(a, b);
  const L = Math.abs(ra - rb) + across;
  const net = Math.max(0.3 * o.accel, o.accel - g);
  let T = Math.min(Math.max(2 * Math.sqrt(L / net), 600), 4 * 3600);
  T = Math.min(T, 0.5 * o.maxTof);
  let depart = tReady;
  if (orbiting) depart = overheadDeparture(a, b, W, tReady, T);
  const dv = orbiting ? 1.25 * Math.sqrt(W.def.mu / Math.max(ra, rb)) + g * T * 0.3 : 2 * Math.sqrt(g * L) + net * T;
  return { mode: 'local', depart, arrive: depart + T, dv, dvOut: dv / 2, dvIn: dv / 2, accel: o.accel };
}

const ua = vec3(), ub = vec3(), uva = vec3();

/** Signed angle (rad) of the station ahead of the ground port, about the station's orbit normal, at t. */
function phaseOf(st: Port, gr: Port, W: Body, t: number): number {
  pointIn({ body: st.body, port: st }, W, t, ua, uva);
  pointIn({ body: gr.body, port: gr }, W, t, ub);
  const n = normalOf(ua, uva);
  const c = cross(ub, ua, vec3());
  return Math.atan2(dot(n, c), dot(ub, ua));
}

/**
 * When to leave so that the station passes over the ground port halfway
 * through the hop: a linear fit of the relative phase (the station's orbit
 * is near circular, the ground turns steadily), good to a few degrees.
 */
function overheadDeparture(a: Port, b: Port, W: Body, tReady: number, T: number): number {
  const st = a.kind === 'station' ? a : b, gr = a.kind === 'station' ? b : a;
  if (gr.kind === 'station') return tReady; // station to station round one world: no wait (not used yet)
  const el = st.body.def.elements!;
  const n0 = Math.sqrt(st.body.orbitMu / Math.abs(el.a) ** 3);
  const probe = Math.min(600, 0.05 * (2 * Math.PI) / n0);
  let mid = tReady + T / 2;
  const p0 = phaseOf(st, gr, W, mid);
  const p1 = phaseOf(st, gr, W, mid + probe);
  const rate = (((p1 - p0 + 3 * Math.PI) % (2 * Math.PI)) - Math.PI) / probe;
  if (!(Math.abs(rate) > 1e-7)) return tReady;
  // Next time the phase comes round to zero.
  const ahead = rate > 0 ? (((-p0 % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) : (((p0 % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI));
  mid += ahead / Math.abs(rate);
  const synodic = (2 * Math.PI) / Math.abs(rate);
  while (mid - T / 2 < tReady) mid += synodic;
  return mid - T / 2;
}

function fastTiming(a: Port, b: Port, HA: Body, HB: Body, tReady: number, o: TimingOpts): Timing {
  const C = commonFrame(HA, HB);
  const A: Point = { body: a.body, port: a, hover: isGround(a) ? hoverHeight(a.body) : 0 };
  const B: Point = { body: b.body, port: b, hover: isGround(b) ? hoverHeight(b.body) : 0 };
  const up = isGround(a) ? groundLeg(a.body, o.accel) : { time: 0, dv: 0 };
  const down = isGround(b) ? groundLeg(b.body, o.accel) : { time: 0, dv: 0 };
  const budget = Math.max(600, o.maxTof - up.time - down.time);
  const t0 = tReady + up.time;
  const D0 = len(sub(pointIn(B, C, t0, vec3()), pointIn(A, C, t0, vec3())));
  let accel = o.accel;
  let T = 2 * Math.sqrt(D0 / accel);
  const D1 = len(sub(pointIn(B, C, t0 + T, vec3()), pointIn(A, C, t0 + T, vec3())));
  T = 2 * Math.sqrt(Math.max(D0, D1) / accel);
  if (T > budget) {
    // Running late: push harder to keep the timetable (the torch has the delta-v; it costs caloric).
    accel *= (T / budget) ** 2;
    T = budget;
  }
  const dvMain = accel * T;
  return {
    mode: 'fast', depart: tReady, arrive: t0 + T + down.time, dv: dvMain + up.dv + down.dv,
    dvOut: dvMain / 2 + up.dv, dvIn: dvMain / 2 + down.dv, accel,
  };
}

/** The legs' frames for an economy voyage: up through the spheres left, the common frame, down through those entered. */
function chainOf(HA: Body, HB: Body): { up: Body[]; C: Body; down: Body[] } {
  const C = commonFrame(HA, HB);
  const up: Body[] = [];
  for (let x = HA; x !== C; x = x.parent!) up.push(x);
  const down: Body[] = [];
  for (let x = HB; x !== C; x = x.parent!) down.unshift(x);
  return { up, C, down };
}

const cA = vec3(), cB = vec3(), vA = vec3(), vB = vec3();

function economyTiming(a: Port, b: Port, HA: Body, HB: Body, tReady: number, o: TimingOpts): Timing | null {
  const { up, C, down } = chainOf(HA, HB);
  const muC = C.def.mu;
  const upGround = isGround(a) ? groundLeg(a.body, o.accel) : null;
  const downGround = isGround(b) ? groundLeg(b.body, o.accel) : null;
  const A: Point = { body: a.body, port: a, hover: upGround ? hoverHeight(a.body) : 0 };
  const B: Point = { body: b.body, port: b, hover: downGround ? hoverHeight(b.body) : 0 };
  // The top-level ends: the outermost body left (or the port itself, if it is in the common frame), and the same inbound.
  const top1: Point = up.length ? { body: up[up.length - 1] } : A;
  const top2: Point = down.length ? { body: down[0] } : B;
  const r1 = len(pointIn(top1, C, tReady, vec3())), r2 = len(pointIn(top2, C, tReady, vec3()));
  const tH = hohmannTime(r1, r2, muC);
  const [h1, h2] = hohmannVinf(r1, r2, muC);
  // Time in each sphere crossed: its estimate radius over a likely excess speed.
  const soiTime = (x: Body, vinf: number, top: boolean) => {
    const rx = soiRadius(x);
    const vOrb = x.parent && x.def.elements ? Math.sqrt(x.parent.def.mu / Math.abs(x.def.elements.a)) : 0;
    const v = Math.max(vinf, top ? 300 : 0.3 * vOrb, Math.sqrt(x.def.mu / rx));
    return rx / v;
  };
  const upTimes = up.map((x, i) => soiTime(x, h1, i === up.length - 1));
  const downTimes = down.map((x, i) => soiTime(x, h2, i === 0));
  const t0 = tReady + (upGround?.time ?? 0);
  const sumUp = upTimes.reduce((s, x) => s + x, 0), sumDown = downTimes.reduce((s, x) => s + x, 0);
  const fixed = (upGround?.time ?? 0) + sumUp + sumDown + (downGround?.time ?? 0);
  const room = o.maxTof - fixed;
  if (!(room > 0)) return null;
  const n = normalOf(pointIn(top1, C, t0 + sumUp, vec3(), vA), vA);
  let best: { cruise: number; cost: number; u1: Vec3; u2: Vec3; v1: number; v2: number } | null = null;
  const shares = [0.65, 0.85, 1.05, 1.3];
  for (const s of shares) {
    const cruise = s * tH;
    if (cruise > room) continue;
    const ts = t0 + sumUp, te = ts + cruise;
    pointIn(top1, C, ts, cA, vA);
    pointIn(top2, C, te, cB, vB);
    const L = quickLambert(cA, cB, cruise, muC, n);
    if (!L) continue;
    const d1 = sub(L.v1, vA, vec3()), d2 = sub(L.v2, vB, vec3());
    const v1 = len(d1), v2 = len(d2);
    // A small seeded preference keeps a fleet from all picking exactly the same arc.
    const cost = (v1 + v2) * (1 + 0.03 * Math.abs(s - 1 - ((o.pick ?? 0.5) - 0.5)));
    if (!best || cost < best.cost) best = { cruise, cost, u1: unitOf(d1), u2: unitOf(d2), v1, v2 };
  }
  if (!best) return null;
  // Delta-v by patched conics: at each port the burn from her own orbit (or the ground's) onto the
  // escape or capture hyperbola, or the excess speed itself where she starts in the common frame.
  const portBurn = (P: Point, H: Body, vinf: number, ground: { dv: number } | null, crossed: boolean) => {
    if (!crossed) return vinf + (ground?.dv ?? 0);
    const r = Math.max(H.def.radius, len(pointIn(P, H, tReady, vec3(), vB)));
    const vHere = ground ? Math.sqrt(H.def.mu / r) : len(vB);
    return Math.abs(Math.sqrt(vinf * vinf + (2 * H.def.mu) / r) - vHere) + (ground?.dv ?? 0);
  };
  const dvOut = portBurn(A, HA, best.v1, upGround, up.length > 0);
  const dvIn = portBurn(B, HB, best.v2, downGround, down.length > 0);
  const times: number[] = [tReady];
  let t = t0;
  times.push(t);
  for (const x of upTimes) times.push((t += x));
  t += best.cruise;
  for (const x of downTimes) times.push(t), (t += x);
  times.push(t);
  const arrive = t + (downGround?.time ?? 0);
  times.push(arrive);
  return {
    mode: 'economy', depart: tReady, arrive, dv: dvOut + dvIn, dvOut, dvIn, accel: o.accel,
    frames: [...up, C, ...down], times, up: up.length, uOut: best.u1, uIn: best.u2,
  };
}

// ------------------------------------------------------------------ the path

/**
 * The voyage's path, as segments from depart to arrive. Deterministic in the
 * ports and the timing. A Lambert solve that fails (ends nearly opposite) is
 * replaced by a powered blend between the same points, so nothing is missing.
 */
export function voyagePath(a: Port, b: Port, T: Timing): Seg[] {
  const HA = homeOf(a), HB = homeOf(b);
  if (T.mode === 'local') {
    const orbiting = a.kind === 'station' || b.kind === 'station';
    const W = HA;
    let hump = 0;
    if (!orbiting) hump = 0.12 * W.def.radius * arcBetween(a, b);
    return [{ k: 'blend', t0: T.depart, t1: T.arrive, frame: W, a: { body: a.body, port: a }, b: { body: b.body, port: b }, polar: true, hump }];
  }
  const segs: Seg[] = [];
  const A0: Point = { body: a.body, port: a }, B0: Point = { body: b.body, port: b };
  const A: Point = isGround(a) ? { body: a.body, port: a, hover: hoverHeight(a.body) } : A0;
  const B: Point = isGround(b) ? { body: b.body, port: b, hover: hoverHeight(b.body) } : B0;
  if (T.mode === 'fast') {
    const C = commonFrame(HA, HB);
    const up = isGround(a) ? groundLeg(a.body, T.accel).time : 0, down = isGround(b) ? groundLeg(b.body, T.accel).time : 0;
    if (up) segs.push({ k: 'blend', t0: T.depart, t1: T.depart + up, frame: a.body, a: A0, b: A, polar: true, hump: 0 });
    segs.push({ k: 'blend', t0: T.depart + up, t1: T.arrive - down, frame: C, a: A, b: B, polar: false, hump: 0, avoid: [...new Set([C, HA, HB])] });
    if (down) segs.push({ k: 'blend', t0: T.arrive - down, t1: T.arrive, frame: b.body, a: B, b: B0, polar: true, hump: 0 });
    return segs;
  }
  // Economy: the waypoints, then a Lambert arc in each leg's frame.
  const F = T.frames!, times = T.times!;
  const nLegs = F.length;
  // times: [depart, start of first leg, joins..., end of last leg, arrive]
  const t0 = times[1], tEnd = times[times.length - 2];
  const legT = times.slice(1, times.length - 1); // nLegs + 1 entries
  if (legT.length !== nLegs + 1) throw new Error('bad economy timing');
  if (t0 > T.depart) segs.push({ k: 'blend', t0: T.depart, t1: t0, frame: a.body, a: A0, b: A, polar: true, hump: 0 });
  // Waypoints: A, exits of the bodies left (outward), entries of the bodies entered (inward), B.
  const ci = T.up!;
  const pts: Point[] = [A];
  // Exit points of F[0..ci-1], outermost first worked out, then put in order.
  const exits: Point[] = new Array(ci);
  let outer: { P: Point; frame: Body; t: number } | null = null;
  for (let i = ci - 1; i >= 0; i--) {
    const X = F[i], r = soiRadius(X), t = legT[i + 1];
    let dir: Vec3;
    if (i === ci - 1) dir = T.uOut!;
    else {
      // Toward where she leaves the next sphere out, as seen from this body.
      const tgt = pointIn(outer!.P, outer!.frame, outer!.t, vec3());
      dir = unitOf(sub(tgt, stateIn(X, outer!.frame, t, vec3()), vec3()));
    }
    exits[i] = { body: X, off: scale(dir, r, vec3()) };
    outer = { P: exits[i], frame: F[i + 1], t };
  }
  pts.push(...exits);
  const entries: Point[] = [];
  let prev: { P: Point; frame: Body; t: number } | null = null;
  for (let i = ci + 1; i < nLegs; i++) {
    const Y = F[i], r = soiRadius(Y), t = legT[i];
    let dir: Vec3;
    if (i === ci + 1) dir = scale(T.uIn!, -1, vec3());
    else {
      // From where she comes in: the entry point of the sphere outside this one.
      const from = pointIn(prev!.P, prev!.frame, prev!.t, vec3());
      dir = unitOf(sub(from, stateIn(Y, prev!.frame, t, vec3()), vec3()));
    }
    const P: Point = { body: Y, off: scale(dir, r, vec3()) };
    entries.push(P);
    prev = { P, frame: F[i - 1], t };
  }
  pts.push(...entries, B);
  if (pts.length !== nLegs + 1) throw new Error('bad economy waypoints');
  const r1 = vec3(), r2 = vec3(), w1 = vec3(), w2 = vec3();
  for (let i = 0; i < nLegs; i++) {
    const Fr = F[i], s0 = legT[i], s1 = legT[i + 1];
    pointIn(pts[i], Fr, s0, r1, w1);
    pointIn(pts[i + 1], Fr, s1, r2, w2);
    const n = normalOf(r1, len(w1) > 0 ? w1 : vec3(-r1.y, r1.x, 0));
    const L = s1 > s0 ? quickLambert(r1, r2, s1 - s0, Fr.def.mu, n) : null;
    let ok = false;
    if (L) {
      const el = elementsFromState(r1, L.v1, Fr.def.mu, s0);
      const cor = arcCheck(el, Fr.def.mu, s0, s1, r1, r2);
      if (cor) {
        segs.push({ k: 'arc', t0: s0, t1: s1, frame: Fr, el, mu: Fr.def.mu, cor, avoid: [Fr] });
        ok = true;
      }
    }
    if (!ok) segs.push({ k: 'blend', t0: s0, t1: s1, frame: Fr, a: pts[i], b: pts[i + 1], polar: false, hump: 0, avoid: [Fr, ...Fr.children.filter((c) => c.def.mu > 0 && (c === pts[i].body || c === pts[i + 1].body))] });
  }
  if (T.arrive > tEnd) segs.push({ k: 'blend', t0: tEnd, t1: T.arrive, frame: b.body, a: B, b: B0, polar: true, hump: 0 });
  return segs;
}

/**
 * Does the conic really run from r1 (at s0) to near r2 (at s1), sanely in
 * between? Kepler's equation is ill-conditioned for orbits within a hair of
 * parabolic, and a bad solve misses by a long way: such an arc is not used.
 * Returns the end correction, or null.
 */
function arcCheck(el: Elements, mu: number, s0: number, s1: number, r1: Vec3, r2: Vec3): Vec3 | null {
  if (!(Math.abs(el.e - 1) > 1e-3)) return null;
  const big = Math.max(len(r1), len(r2));
  const p = vec3();
  stateAt(el, mu, s0, p);
  if (!(len(sub(p, r1, p)) < 1e-6 * big + 100)) return null;
  stateAt(el, mu, (s0 + s1) / 2, p);
  if (!(len(p) < 4 * big)) return null;
  stateAt(el, mu, s1, p);
  const cor = sub(r2, p, vec3());
  return len(cor) < 1e-4 * big + 1000 ? cor : null;
}

const sa = vec3(), sb = vec3(), sk = vec3();

/**
 * How close a straight torch leg (or a coasting estimate) may come to a
 * body's centre: a star's 0.2 AU, a world's surface plus half the height of
 * its hover point. A path that would pass nearer is pushed out to it
 * (continuously): the estimate's stand-in for steering round.
 */
export const safeRadius = (b: Body) => (b.def.kind === 'star' ? 3e10 : b.def.radius + 0.5 * hoverHeight(b));

const sq = vec3();
function keepOut(seg: Seg, t: number, out: Vec3): Vec3 {
  if (!seg.avoid) return out;
  for (const b of seg.avoid) {
    if (b === seg.frame) sq.x = sq.y = sq.z = 0;
    else if (b.parent === seg.frame) stateAt(b.def.elements!, b.orbitMu, t, sq);
    else stateIn(b, seg.frame, t, sq);
    const dx = out.x - sq.x, dy = out.y - sq.y, dz = out.z - sq.z;
    const r = Math.hypot(dx, dy, dz), rs = safeRadius(b);
    if (r < rs && r > 0) {
      const k = rs / r;
      out.x = sq.x + dx * k; out.y = sq.y + dy * k; out.z = sq.z + dz * k;
    }
  }
  return out;
}

/** Position on a segment at t (clamped to it), relative to the segment's frame. */
export function segPos(seg: Seg, t: number, out = vec3()): Vec3 {
  const tt = Math.min(seg.t1, Math.max(seg.t0, t));
  const s = seg.t1 > seg.t0 ? (tt - seg.t0) / (seg.t1 - seg.t0) : 1;
  if (seg.k === 'arc') {
    stateAt(seg.el, seg.mu, tt, out);
    out.x += seg.cor.x * s; out.y += seg.cor.y * s; out.z += seg.cor.z * s;
    return keepOut(seg, tt, out);
  }
  pointIn(seg.a, seg.frame, tt, sa);
  pointIn(seg.b, seg.frame, tt, sb);
  const h = ease(s);
  if (!seg.polar) {
    out.x = sa.x + (sb.x - sa.x) * h; out.y = sa.y + (sb.y - sa.y) * h; out.z = sa.z + (sb.z - sa.z) * h;
    return keepOut(seg, tt, out);
  }
  // Round the frame body's centre: swing the direction across, ease the height, loft a ground hop.
  const ra = len(sa), rb = len(sb);
  const cosw = Math.max(-1, Math.min(1, dot(sa, sb) / (ra * rb || 1)));
  const w = Math.acos(cosw);
  let k1: number, k2: number;
  if (w < 1e-6) { k1 = 1 - h; k2 = h; } else { const sw = Math.sin(w); k1 = Math.sin((1 - h) * w) / sw; k2 = Math.sin(h * w) / sw; }
  sk.x = (sa.x / ra) * k1 + (sb.x / rb) * k2;
  sk.y = (sa.y / ra) * k1 + (sb.y / rb) * k2;
  sk.z = (sa.z / ra) * k1 + (sb.z / rb) * k2;
  const r = ra + (rb - ra) * h + seg.hump * 4 * s * (1 - s);
  return scale(unitOf(sk, sk), r, out);
}

/** Is the drive burning at t: fast legs throughout, local hops throughout, economy legs at the ends for dv/accel. */
export function burning(T: Timing, t: number): boolean {
  if (t < T.depart || t > T.arrive) return false;
  if (T.mode !== 'economy') return true;
  const a = Math.max(1e-3, T.accel);
  return t < T.depart + T.dvOut / a || t > T.arrive - T.dvIn / a;
}
