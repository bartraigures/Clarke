// Floating stations (docs/giants.md 4.2 and stage G5): stations held up in a
// world's air by buoyancy, drifting with its wind. Pure and DOM-free; SI
// units, float64. Nothing here knows Venus: a station is data (sol.ts
// BodyDef.float: where it floats, what it weighs, its envelope and deck)
// and the air is its world's record (aero.ts airOf: density, temperature,
// mean molar mass and the zonal wind table).
//
// Lift. Buoyancy is (rho_air - rho_gas) g V. The lifting gas sits at the
// air's own pressure (a soft envelope), so rho_gas = rho_air (M_gas / M_air)
// (T_air / T_gas):
//   * in an air heavier than breathable air (carbon dioxide, 43-44 g/mol):
//     breathable air at the ambient temperature, 29 g/mol, lifts by itself
//     (a third of the air's density on Venus), and the envelope is the
//     habitat;
//   * in hydrogen air (the giants, 2.2-2.6 g/mol): only hot hydrogen lifts,
//     here at twice the ambient temperature (about half the air's density);
//   * any other air (nitrogen, as Titan's, near breathable air's weight):
//     hydrogen at the ambient temperature.
// Weight and lift both scale with the local g, so the level is where the
// lift per cubic metre times V equals the mass: lift(h) V = m.
//
// Holding the level. Above the level the air thins and lift falls short of
// her weight; below it lift exceeds it: a restoring force of about
// m g / H per metre (H the scale height), a vertical bob of period
// 2 pi sqrt(H / g) (about 2.5 minutes on Venus) that the envelope's drag and
// the trim valves damp (BOB.zeta). A change of mass dm moves the level by
// about H dm / m: a 100 t Lighter landing on a 120,000 t station lowers
// it by about 5 m (0.01 % of its height). The deck is drawn and flown at the
// trimmed level (her ballast and valves take out what landers and cargo do).
//
// Drift. The station holds its latitude and rides the zonal wind at its
// level: its longitude advances at u / r rad/s against the body (u the
// wind at the equator; at latitude lat the wind is u cos(lat) on a circle
// of radius r cos(lat), so the turn rate is the same). So it is fixed in a
// frame that turns about the body's axis at the body's rate plus u / r: the
// DECK FRAME. Its view of the body (deckBody) is the body itself in every
// figure (mass, radius, air, tilt, pole) except its turning, so the surface
// code (surface.ts frames, landed state, touchdown; surfacepilot.ts and
// entry.ts guidance) lands on the deck as on a pad on the ground, with the
// deck standing still in that frame. Positions in that frame are deck-frame
// latitude and longitude; the body-fixed longitude of the station is the
// deck frame's longitude plus the angle the deck frame has gained on the
// body. Everything is a closed form of time: the same at any time warp.
//
// Shape (the owner, 2026-12-13: "longer tethers with vertical landing on a
// deck and multiple balloons"; then "much longer lines with platforms on
// multiple levels the same width. Needs to be enormous"). Many envelopes on
// a ring, tied by a truss ring through their centres, so losing one does not
// drop her (she sinks to where the rest hold her: Float.levelOneLost). Under
// the open middle of the ring hangs a stack of decks, all the same width,
// strung on vertical lines round their rims and bridled up to the truss
// ring, the top one about a kilometre down. Every deck but the top has a
// deck overhead, so a lander comes in from the side (SurfacePilot, Aim.side):
// down beside the stack in open air to a point `approach.out` beyond the
// rim (the airbrake ends `approach.above` over the top deck there), down to
// hover with her feet `approach.hover` over her deck, in sideways under the
// deck above (the levels are far enough apart for her whole height and
// more), then straight down. Lift-off is the same backwards, then straight
// up beside the stack and through the open middle of the ring, clear above
// the envelopes, before she pitches over. Keep-out volumes (margins round
// every envelope and line, keepOutClearance; the decks as solid) and her
// plume (plumeClearance: it never reaches an envelope) are checked along the
// autopilots' flights in the tests. Hand flying does all this too: the
// ground under her (deckGround, given her height) is the deck below her.
// The stack is held rigid to the cluster: its bridles splay from the rims
// out to the ring, which holds it sideways far more stiffly than a
// pendulum, so no sway is flown (Float.swayPeriod gives what a single
// pendulum of the whole hang would swing at, for scale).
//
// One floating station per world for now (deckBody picks the first): a
// world with two would need the landing code to take its frame from the
// station landed on (Landed.deck is recorded for that).
import { airOf, density, pressure, temperature, zonalWind, type Air } from './aero';
import { vec3, type Vec3 } from './kepler';
import { pointFrame, rangeBearing, spinAngle, toLocal, type Ground, type Pad, type SurfaceSite, type Touchdown, type Contact, type Gear, classifyTouchdown, PACKET_GEAR } from './surface';
import type { BodyDef } from './sol';
import type { Body } from './system';
import { landability } from './worldground';

const TAU = Math.PI * 2;
const D = Math.PI / 180;

/** Breathable air's mean molar mass (nitrogen and oxygen, as Earth's), kg/mol. */
export const BREATHABLE_M = 0.028964;
/** Hydrogen's, kg/mol. */
export const HYDROGEN_M = 0.002016;
/** In hydrogen air, the lifting hydrogen is kept at this many times the ambient temperature (docs/giants.md 4.2). */
export const HOT_HYDROGEN = 2;

export type LiftGas = 'breathable' | 'hydrogen' | 'hot hydrogen';

/** Which gas lifts in this air, its molar mass and its temperature over the ambient. */
export function liftGasFor(air: Air): { gas: LiftGas; M: number; heat: number } {
  if (air.gas === 'h2he') return { gas: 'hot hydrogen', M: HYDROGEN_M, heat: HOT_HYDROGEN };
  if (air.M > 1.2 * BREATHABLE_M) return { gas: 'breathable', M: BREATHABLE_M, heat: 1 };
  return { gas: 'hydrogen', M: HYDROGEN_M, heat: 1 };
}

/** Density of the lifting gas at height h (the air's pressure, its own temperature), kg/m^3. */
export function gasDensity(air: Air, h: number): number {
  const g = liftGasFor(air);
  return (density(air, h) * (g.M / air.M)) / g.heat;
}

/** Lift per cubic metre of envelope at height h, kg/m^3: rho_air - rho_gas. */
export const liftDensity = (air: Air, h: number): number => density(air, h) - gasDensity(air, h);

/** Buoyancy on an envelope of volume V at height h, N: (rho_air - rho_gas) g V. */
export const buoyancy = (air: Air, h: number, V: number): number => {
  const r = air.R + h;
  return liftDensity(air, h) * (air.mu / (r * r)) * V;
};

/** The height over the mean radius (m) where an envelope of volume V holds up mass m: lift(h) V = m. NaN if it cannot float in this air. */
export function floatLevel(air: Air, V: number, m: number): number {
  const need = m / V;
  let lo = air.h0, hi = air.top;
  if (!(liftDensity(air, lo) >= need)) return NaN;
  if (liftDensity(air, hi) >= need) return NaN;
  for (let i = 0; i < 80; i++) {
    const mid = 0.5 * (lo + hi);
    if (liftDensity(air, mid) > need) lo = mid; else hi = mid;
  }
  return 0.5 * (lo + hi);
}

/** Envelope volume (m^3) that floats mass m at height h. */
export const envelopeFor = (air: Air, h: number, m: number): number => m / liftDensity(air, h);

/** Net upward acceleration (m/s^2) on a station of volume V and mass m at height h: g (lift V / m - 1). Positive below its level. */
export function restoring(air: Air, V: number, m: number, h: number): number {
  const r = air.R + h;
  return (air.mu / (r * r)) * ((liftDensity(air, h) * V) / m - 1);
}

/** Damping of the vertical bob (envelope drag and trim valves): a share of critical. */
export const BOB = { zeta: 0.4 };

/**
 * The station's height error x (m from its level) and rate after t seconds,
 * from x0 and v0: the damped bob x'' + 2 zeta w x' + w^2 x = 0 in closed form
 * (the same whatever the time warp). w from the restoring stiffness.
 */
export function bob(x0: number, v0: number, t: number, w: number, zeta = BOB.zeta): { x: number; v: number } {
  const a = zeta * w, wd = w * Math.sqrt(1 - zeta * zeta);
  const e = Math.exp(-a * t), c = Math.cos(wd * t), s = Math.sin(wd * t);
  const B = (v0 + a * x0) / wd;
  const x = e * (x0 * c + B * s);
  const v = e * (-a * (x0 * c + B * s) + (-x0 * wd * s + B * wd * c));
  return { x, v };
}

// ---------------------------------------------------------------- one station

/** A floating station's figures, from its data and its world's air. */
/** One deck of the stack: its height over the mean radius (its top), and the deck as a landing site (positions in the DECK FRAME). */
export interface DeckLevel {
  n: number;
  height: number;
  site: SurfaceSite;
  pressure: number;
  temperature: number;
}

export interface Float {
  def: BodyDef;
  /** The world it floats in. */
  body: string;
  air: Air;
  gas: LiftGas;
  /** Mass, kg; each envelope's radius, m; their number; their whole volume, m^3. */
  mass: number;
  envelope: number;
  count: number;
  volume: number;
  /** Height of the envelopes' centres over the mean radius, m (the station's level). */
  level: number;
  /** Lift now, N (equal to her weight at the level). */
  liftN: number;
  /** With one envelope lost: the level she sinks to, m (NaN: she cannot float), and the margin then left before 1 bar, kg. */
  levelOneLost: number;
  marginOneLost: number;
  /** Air pressure (Pa) and temperature (K) at the level. */
  pressure: number;
  temperature: number;
  /** Lift per cubic metre at the level, kg/m^3. */
  lift: number;
  /** Extra mass she could take on before sinking to the level where the air is 1 bar (or deeper air's limit), kg, and as a share of her mass. */
  margin: number;
  marginShare: number;
  /** Restoring stiffness, (m/s^2) per m of height error, and the bob's natural angular rate, rad/s. */
  stiffness: number;
  omega: number;
  /** Zonal wind at the level, m/s at the equator, with the body's spin. */
  wind: number;
  /** Turn rate of the station about the body's axis, against the body, rad/s (signed: the body's sense positive). */
  drift: number;
  /** Turn rate of the deck frame (the body's rate plus the drift, in the body's sense), rad/s. */
  rate: number;
  /** Time to drift once round the body, s. */
  period: number;
  /** The top deck's height over the mean radius, m; every deck's radius from the stack's axis. */
  deckHeight: number;
  deckRadius: number;
  /** The decks, top first. */
  levels: DeckLevel[];
  /** The top deck's site (levels[0].site). */
  site: SurfaceSite;
  /**
   * The station's shape in its local axes (x east, y north, z up; origin on
   * its axis at its level): the envelopes' centres; the lines (vertical
   * down the stack, and the bridles up to the truss ring); each deck's
   * top centre (z), its thickness and radius.
   */
  shape: { envelopes: Vec3[]; tethers: [Vec3, Vec3][]; decks: number[]; thick: number };
  /** A station in nodes (BodyDef.float.nodes): the nodes' centres (at the envelopes' level), the spans (truss booms) and the habitat streets under them, local axes. Null: one ring of envelopes. */
  nodes: { centres: Vec3[]; spans: [Vec3, Vec3][]; streets: [Vec3, Vec3][]; street: number } | null;
  /** Who may land: 'thick' (Lighters) or 'deep' (tenders). */
  rating: 'thick' | 'deep';
  /** Keep-out margins round envelopes and lines, m (data). */
  keepOut: { envelope: number; tether: number };
  /** The stack's sizes from the landers (stackFit): clear height between decks, spacing, spot radius, the opening between lines, and the biggest lander that fits. */
  stack: ReturnType<typeof stackFit>;
  /** The side approach (data: sol.ts float.approach). */
  approach: { out: number; hover: number; above: number };
  /** Height over a deck to climb straight up to before pitching over (clear above the envelopes' keep-out), m, per level. */
  climb: number[];
  /** A pendulum the length of the whole hang (bridles and stack): its period, s (not flown: the bridles hold it; see the head of the file). */
  swayPeriod: number;
}

/** A lander's size, as the decks are sized for it: her height legs down (feet to top) and her width (her feet's circle, or her hull, whichever is wider), m. */
export interface LanderSize {
  name: string;
  height: number;
  width: number;
}

/** When no lander is known (a world with none listed), the decks are sized for one this big. */
export const DEFAULT_LANDER: LanderSize = { name: 'a 40 m lander', height: 40, width: 20 };

/**
 * The stack's sizes from the landers that may use it (the tallest and the
 * widest), the station's data (headroom, margins, lines, approach.hover,
 * keepOut.tether, minRadius):
 *   clear height between decks = the larger of headroom x the tallest, and
 *     her hover height over the deck + her height + the vertical error, the
 *     sway and the clear air over her top (rounded up to 10 m);
 *   landing spot radius = the larger of half the widest x 1.5 and half her
 *     width + 2 x the lateral error (rounded up to 5 m);
 *   the opening between two lines at the rim (less their keep-out) at least
 *     headroom x the widest: sets the decks' radius, with room for four spots;
 *   the biggest lander that still fits: what is left after the margins.
 */
export function stackFit(fl: NonNullable<BodyDef['float']>, landers: readonly LanderSize[]): {
  clear: number; spacing: number; padRadius: number; padAt: number; radius: number; opening: number; fit: { height: number; width: number }; tallest: LanderSize; widest: LanderSize;
} {
  const st = fl.stack, m = st.margins, ls = landers.length ? landers : [DEFAULT_LANDER];
  const tallest = ls.reduce((a, b) => (b.height > a.height ? b : a));
  const widest = ls.reduce((a, b) => (b.width > a.width ? b : a));
  const H = tallest.height, W = widest.width;
  const up = (x: number, k: number) => Math.ceil(x / k - 1e-9) * k;
  const clear = up(Math.max(st.headroom * H, fl.approach.hover + H + m.vertical + m.sway + m.top), 10);
  const padRadius = up(Math.max(0.75 * W, W / 2 + 2 * m.lateral), 5);
  // Four spots on the axes: neighbours a lateral error apart, edge to edge.
  const padAt = up((2 * padRadius + 2 * m.lateral) / Math.SQRT2, 5);
  const half = Math.sin(Math.PI / st.lines);
  const radius = up(Math.max(st.minRadius, (st.headroom * W + 2 * fl.keepOut.tether) / (2 * half), padAt + padRadius + 2 * m.lateral), 10);
  const opening = 2 * radius * half - 2 * fl.keepOut.tether;
  const fit = {
    height: clear - fl.approach.hover - m.vertical - m.sway - m.top,
    width: Math.min(opening - 2 * m.lateral, 2 * (padRadius - 2 * m.lateral) + 0 * W),
  };
  return { clear, spacing: clear + st.thick, padRadius, padAt, radius, opening, fit, tallest, widest };
}

/** A ship's size for the decks (LanderSize), from her landing gear and nose. */
export function sizeOf(ship: { legs?: { foot: number; span: number } | null; belly: { foot: number; span: number }; noseTip: number }, name = 'she'): LanderSize {
  const g = ship.legs ?? ship.belly;
  return { name, height: g.foot + ship.noseTip, width: 2 * Math.max(g.span, ship.belly.span) };
}

/** The deck level a site id names, or null. */
export const levelOfSite = (f: Float, id: string): DeckLevel | null => f.levels.find((l) => l.site.id === id) ?? (id === f.def.id ? f.levels[0] : null);

/** A point's clearance from a station's keep-out volume, m (negative: inside it), p in its local axes (Float.shape). The decks count as solid, with no margin (she lands on them). */
export function keepOutClearance(f: Float, p: Vec3, opts: { decks?: boolean } = {}): number {
  let c = Infinity;
  const rEnv = f.envelope + f.keepOut.envelope;
  for (const e of f.shape.envelopes) c = Math.min(c, Math.hypot(p.x - e.x, p.y - e.y, p.z - e.z) - rEnv);
  for (const [a, b] of f.shape.tethers) c = Math.min(c, segDist(p, a, b) - f.keepOut.tether);
  if (opts.decks !== false) {
    const rr = Math.hypot(p.x, p.y);
    for (const z of f.shape.decks) {
      const dz = p.z > z ? p.z - z : p.z < z - f.shape.thick ? z - f.shape.thick - p.z : 0;
      const dr = Math.max(0, rr - f.deckRadius);
      c = Math.min(c, Math.hypot(dz, dr));
    }
  }
  return c;
}

function segDist(p: Vec3, a: Vec3, b: Vec3): number {
  const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z, L2 = dx * dx + dy * dy + dz * dz;
  const k = L2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy + (p.z - a.z) * dz) / L2)) : 0;
  return Math.hypot(p.x - a.x - k * dx, p.y - a.y - k * dy, p.z - a.z - k * dz);
}

/**
 * Her plume against the envelopes: the least clearance, m, from the line `len`
 * m long from her drive (p, local axes) along `dir` (local, unit: the way the
 * exhaust goes) to any envelope's skin (negative: it reaches one). The jet of
 * 10 km/s steam is taken as a line a kilometre long, generously: in half a
 * bar it mixes out within a few hundred metres.
 */
export function plumeClearance(f: Float, p: Vec3, dir: Vec3, len = 1000): number {
  const b = vec3(p.x + dir.x * len, p.y + dir.y * len, p.z + dir.z * len);
  let c = Infinity;
  for (const e of f.shape.envelopes) c = Math.min(c, segDist(e, p, b) - f.envelope);
  return c;
}

/** A position (relative to the body's centre, system axes, at time t) in the station's local axes, through its deck frame. */
export function toStation(view: Body, f: Float, r: Vec3, t: number): Vec3 {
  const fl = f.def.float!;
  const fr = pointFrame(view, fl.lat, fl.lon, view.def.radius + f.level, t);
  return toLocal(fr, r, vec3()).p;
}

/** A direction (system axes) in the station's local axes. */
export function dirToStation(view: Body, f: Float, d: Vec3, t: number): Vec3 {
  const fl = f.def.float!;
  const fr = pointFrame(view, fl.lat, fl.lon, view.def.radius + f.level, t);
  return vec3(d.x * fr.east.x + d.y * fr.east.y + d.z * fr.east.z, d.x * fr.north.x + d.y * fr.north.y + d.z * fr.north.z, d.x * fr.up.x + d.y * fr.up.y + d.z * fr.up.z);
}

const FLOATS = new Map<string, { base: BodyDef; f: Float; key: string }>();

/** The body's own turn rate about its axis, rad/s: its sidereal day; a tidally locked moon, its orbit's mean motion (parentMu its parent's GM). */
function bodyRate(base: BodyDef, parentMu = 0): number {
  if (base.dayHours) return TAU / (base.dayHours * 3600);
  const el = base.elements;
  return el && el.a > 0 && parentMu > 0 ? Math.sqrt((parentMu + base.mu) / (el.a * el.a * el.a)) : 0;
}

/**
 * A floating station's figures (memoised per station and world). Throws if
 * its world has no air, or the air cannot hold it up. parentMu: the world's
 * parent's GM, needed only for a tidally locked world (no sidereal day).
 */
export function floatOf(def: BodyDef, base: BodyDef, parentMu = 0, landers: readonly LanderSize[] = []): Float {
  const key = landers.map((l) => `${l.height},${l.width}`).join(';');
  const hit = FLOATS.get(def.id);
  if (hit && hit.base === base && hit.f.def === def && hit.key === key) return hit.f;
  const fl = def.float;
  if (!fl) throw new Error(`${def.id} is not a floating station`);
  const air = airOf(base);
  if (!air) throw new Error(`${def.name}: ${base.name} has no air to float in`);
  const env = fl.envelopes, count = env.count, envelope = env.radius, st = fl.stack;
  const sf = stackFit(fl, landers);
  const mass = fl.tonnes * 1000, volume = count * (4 / 3) * Math.PI * envelope ** 3;
  const level = floatLevel(air, volume, mass);
  if (!Number.isFinite(level)) throw new Error(`${def.name}: cannot float in ${base.name}'s air`);
  const R = base.radius;
  // Sinking deeper adds lift; the margin is what she could take on before she sank to 1 bar (or the bottom of the table).
  let floor = air.h0;
  for (let h = level; h > air.h0; h -= 100) if (pressure(air, h) >= 1e5) { floor = h; break; }
  const margin = Math.max(0, liftDensity(air, floor) * volume - mass);
  // One envelope torn and empty: the rest hold her lower down.
  const vLost = ((count - 1) / count) * volume;
  const levelOneLost = count > 1 ? floatLevel(air, vLost, mass) : NaN;
  const marginOneLost = count > 1 ? liftDensity(air, floor) * vLost - mass : -mass;
  // Shape, local axes: envelopes on the ring; the stack's decks under its middle; vertical lines round the decks' rims; bridles up to the truss ring.
  const envelopes: Vec3[] = [], tethers: [Vec3, Vec3][] = [], decks: number[] = [];
  const nd = fl.nodes;
  let nodes: Float['nodes'] = null;
  if (nd) {
    // Clusters: one envelope in the middle of each node, the rest on a ring round it, just clear of each other (10 m).
    const centres: Vec3[] = [];
    for (let k = 0; k < nd.count; k++) {
      const a = (k * TAU) / nd.count;
      centres.push(vec3(nd.ring * Math.cos(a), nd.ring * Math.sin(a), 0));
    }
    const per = count / nd.count, around = Math.max(0, Math.round(per) - 1), step = 2 * envelope + 10;
    for (let k = 0; k < nd.count; k++) {
      const c = centres[k], n = k === nd.count - 1 ? count - envelopes.length - 1 : around;
      envelopes.push(vec3(c.x, c.y, 0));
      const rr = n > 1 ? Math.max(step, step / (2 * Math.sin(Math.PI / n))) : step;
      for (let i = 0; i < n; i++) {
        const a = (i * TAU) / n + (k * TAU) / nd.count;
        envelopes.push(vec3(c.x + rr * Math.cos(a), c.y + rr * Math.sin(a), 0));
      }
    }
    const spans: [Vec3, Vec3][] = [], streets: [Vec3, Vec3][] = [];
    for (let k = 0; k < nd.count; k++) {
      const a = centres[k], b = centres[(k + 1) % nd.count];
      spans.push([vec3(a.x, a.y, -nd.spanDrop), vec3(b.x, b.y, -nd.spanDrop)]);
      // The street hangs between the two nodes' clusters, not under the envelopes themselves.
      const L = Math.hypot(b.x - a.x, b.y - a.y), cut = Math.min(0.4, (step + envelope) / L);
      const z = -nd.spanDrop - nd.streetDrop;
      streets.push([vec3(a.x + (b.x - a.x) * cut, a.y + (b.y - a.y) * cut, z), vec3(b.x - (b.x - a.x) * cut, b.y - (b.y - a.y) * cut, z)]);
    }
    nodes = { centres, spans, streets, street: 18 };
  } else {
    for (let i = 0; i < count; i++) {
      const a = (i * TAU) / count;
      envelopes.push(vec3(env.ring * Math.cos(a), env.ring * Math.sin(a), 0));
    }
  }
  for (let k = 0; k < st.levels; k++) decks.push(-st.drop - k * sf.spacing);
  const zBottom = decks[decks.length - 1] - st.thick;
  const node = env.ring * Math.cos(Math.PI / count);
  for (let i = 0; i < st.lines; i++) {
    // Lines midway between the landing spots' directions (sol.ts puts the spots on the axes); bridles to the truss ring between two envelopes.
    const a = ((i + 0.5) * TAU) / st.lines;
    const rim = vec3(sf.radius * Math.cos(a), sf.radius * Math.sin(a), 0);
    tethers.push([vec3(rim.x, rim.y, decks[0]), vec3(rim.x, rim.y, zBottom)]);
    if (nodes) {
      // Bridled out to the nearest node's span joint.
      const k = Math.round(a / (TAU / nodes.centres.length)) % nodes.centres.length, c = nodes.centres[k];
      tethers.push([vec3(rim.x, rim.y, decks[0]), vec3(c.x, c.y, -fl.nodes!.spanDrop)]);
      continue;
    }
    const an = Math.round(a / (TAU / count) - 0.5) * (TAU / count) + Math.PI / count;
    tethers.push([vec3(rim.x, rim.y, decks[0]), vec3(node * Math.cos(an), node * Math.sin(an), 0)]);
  }
  // The spans and the streets are structure to keep clear of, as the lines are.
  if (nodes) for (const sp of [...nodes.spans, ...nodes.streets]) tethers.push(sp);
  const wind = zonalWind(air, level);
  const dh = 10;
  const stiffness = -(restoring(air, volume, mass, level + dh) - restoring(air, volume, mass, level - dh)) / (2 * dh);
  const spin = bodyRate(base, parentMu);
  const sense = Math.sign(spin) || 1;
  const drift = (sense * wind) / (R + level);
  const rate = spin + drift;
  const pads: Pad[] = [[1, 0], [0, 1], [-1, 0], [0, -1]].map(([e, n], i) => ({ id: `${i + 1}`, east: e * sf.padAt, north: n * sf.padAt, radius: sf.padRadius }));
  const levels: DeckLevel[] = decks.map((z, k) => {
    const height = level + z;
    const site: SurfaceSite = {
      id: `${def.id}:${k + 1}`, name: `${def.name} deck ${k + 1}`, body: base.id, lat: fl.lat, lon: fl.lon, groundRadius: R + height, pads: pads.map((p) => ({ ...p })),
      level: { reach: sf.radius, fade: 0, apron: sf.radius }, blurb: fl.blurb,
    };
    return { n: k + 1, height, site, pressure: pressure(air, height), temperature: temperature(air, height) };
  });
  const clearTop = envelope + fl.keepOut.envelope + 100;
  const g = base.mu / (R + level) ** 2;
  const f: Float = {
    def, body: base.id, air, gas: liftGasFor(air).gas, mass, envelope, count, volume, level, liftN: buoyancy(air, level, volume), levelOneLost, marginOneLost,
    pressure: pressure(air, level), temperature: temperature(air, level), lift: liftDensity(air, level),
    margin, marginShare: margin / mass, stiffness, omega: Math.sqrt(Math.max(0, stiffness)),
    wind, drift, rate, period: Math.abs(TAU / drift), deckHeight: levels[0].height, deckRadius: sf.radius, levels, site: levels[0].site,
    shape: { envelopes, tethers, decks, thick: st.thick }, nodes, rating: fl.rating ?? 'thick', keepOut: { ...fl.keepOut }, stack: sf, approach: { ...fl.approach },
    climb: decks.map((z) => clearTop - z),
    swayPeriod: TAU * Math.sqrt(-zBottom / g),
  };
  FLOATS.set(def.id, { base, f, key });
  return f;
}

/**
 * The side approach to a landing spot (Aim.side), in the spot's local axes
 * (east, north from it): the point beside the stack she comes down to (out
 * beyond the rim along the spot's own direction from the stack's axis), her
 * feet's height over the deck when sliding in, and how far over the deck the
 * airbrake ends (over the top deck by approach.above).
 */
export function sideApproach(f: Float, level: DeckLevel, pad: Pad): { via: { x: number; y: number }; hover: number; gate: number; climb: number } {
  const d = Math.hypot(pad.east, pad.north);
  const ux = d > 1e-6 ? pad.east / d : 1, uy = d > 1e-6 ? pad.north / d : 0;
  const k = f.deckRadius + f.approach.out - d;
  return { via: { x: ux * k, y: uy * k }, hover: f.approach.hover, gate: f.deckHeight - level.height + f.approach.above, climb: f.climb[level.n - 1] };
}

// ---------------------------------------------------------------- where it is

/** The station's body-fixed latitude and longitude at time t, degrees (longitude advancing with the wind, wrapped to +-180). */
export function floatLatLon(f: Float, t: number): { lat: number; lon: number } {
  const fl = f.def.float!;
  const turned = (f.drift * t) / D;
  return { lat: fl.lat, lon: ((((fl.lon + turned) % 360) + 540) % 360) - 180 };
}

/** Body-fixed longitude (deg) of the deck frame's longitude `lon` at time t (the deck frame has gained drift t on the body). */
export const deckToBodyLon = (f: Float, lon: number, t: number): number => ((((lon + (f.drift * t) / D) % 360) + 540) % 360) - 180;

// ---------------------------------------------------------------- the deck frame

const DECK = Symbol('deck');
const BASE = Symbol('base');
const VIEWS = new WeakMap<Body, { f: Float; view: Body }>();

/**
 * The body as seen from a floating station's deck frame: the same body (a
 * live view: its position, velocity, mass, radius, air and pole are the
 * body's own) but turning at the deck frame's rate, so the station stands
 * still in it. Every surface-code function given this view treats the deck
 * as a pad on fixed ground.
 */
export function deckBody(base: Body, f: Float): Body {
  const hit = VIEWS.get(base);
  if (hit && hit.f === f) return hit.view;
  let src: BodyDef | null = null, def: BodyDef | null = null;
  const defOf = (): BodyDef => {
    if (src !== base.def || !def) {
      src = base.def;
      // Same spin angle as the body at J2000 (spin0); then the deck frame gains f.drift t on it (spinAngle).
      def = { ...src, dayHours: TAU / f.rate / 3600 };
      if (!src.dayHours) def.spin0 = (spinAngle(base, 0) / D);
    }
    return def;
  };
  const view = new Proxy(base, {
    get(t, k, r) {
      if (k === 'def') return defOf();
      if (k === DECK) return f;
      if (k === BASE) return t;
      return Reflect.get(t, k, r);
    },
  });
  VIEWS.set(base, { f, view });
  return view;
}

/** The floating station whose deck frame this body view is, or null (a plain body). */
export const deckOf = (b: Body | null | undefined): Float | null => (b ? ((b as unknown as Record<symbol, Float | undefined>)[DECK] ?? null) : null);
/** The real body behind a deck-frame view (itself for a plain body). */
export const baseOf = (b: Body): Body => (b as unknown as Record<symbol, Body | undefined>)[BASE] ?? b;

/**
 * The ground in the deck frame: under a point at radius r (or, without r,
 * from above everything), the top of the highest deck at or just below it
 * (4 m: a foot just through a deck's top still stands on it) within the
 * decks' radius of the stack's axis; everywhere else, and below the bottom
 * deck, the world's mean radius (no ship stands on Venus's ground: touching
 * it is judged in judgeDeck).
 */
export function deckGround(f: Float, R: number): Ground {
  const s = f.site, reach = f.deckRadius, tops = f.levels.map((l) => l.site.groundRadius);
  // A giant's air has no floor: off the decks there is nothing to stand on at all (radius 0; the crush is the floor: giant.ts).
  const none = f.air.bottomless ? 0 : R;
  return (lat, lon, r) => {
    if (Math.abs(lat - s.lat) * D * tops[0] > reach * 1.5) return none;
    if (rangeBearing(s.lat, s.lon, lat, lon, tops[0]).range > reach) return none;
    if (r === undefined) return tops[0];
    for (const top of tops) if (top <= r + 4) return top;
    return none;
  };
}

/**
 * The lowest the orbit camera may go at (lat, lon), as a radius: the ground
 * there (a deck's top on it, 0 off it in a giant's air); with no ground, a
 * giant's air has no floor (0) and any other world its mean radius.
 */
export function eyeFloor(ground: Ground | null, def: BodyDef, lat: number, lon: number): number {
  if (ground) return ground(lat, lon);
  return airOf(def)?.bottomless ? 0 : def.radius;
}

/** Above this height over the mean radius the ship looks for no ground (ship.ts): the deck's height plus the usual 30 km. */
export const groundCeiling = (b: Body, usual: number): number => usual + Math.max(0, deckOf(b)?.deckHeight ?? 0);

/**
 * A touchdown in a deck frame: on the deck, by the pad rules (surface.ts
 * classifyTouchdown: speeds against the deck, which stands still in its
 * frame), a gentle one off the pads but on the deck counting as down on the
 * deck; anywhere else she has met the world itself.
 */
export function judgeDeck(c: Contact & { ground?: number }, body: Body, gear: Gear = PACKET_GEAR): Touchdown {
  const f = deckOf(body)!;
  const top = f.site;
  const off = rangeBearing(top.lat, top.lon, c.lat, c.lon, top.groundRadius).range;
  const lv = c.ground !== undefined ? f.levels.find((l) => Math.abs(l.site.groundRadius - c.ground!) < 0.5) : f.levels[0];
  if (off > f.deckRadius || !lv) {
    const why = landability(baseOf(body).def).reason;
    return { kind: 'crash', site: null, pad: null, damage: 1, impact: c.down, reason: `came down on ${baseOf(body).def.name} itself (${why})` };
  }
  const s = lv.site;
  if (off + gear.span > f.deckRadius) return { kind: 'crash', site: null, pad: null, damage: 1, impact: c.down, reason: `came down on the edge of ${s.name} and went over the side` };
  const td = classifyTouchdown(c, s.body, gear, [s]);
  if (td.kind === 'ground') return { ...td, site: s, reason: `down on ${s.name}` };
  return td.site ? td : { ...td, site: s };
}

// ---------------------------------------------------------------- who may come

/**
 * Why a ship may not come down to (or lift off from) a floating station's
 * deck, or null if she may: ships never built for thick air ("take a
 * lander"), and torch craft, whose plume (caloric-driven, megawatts per
 * tonne) would burn the station's air and envelope: the deck's air must
 * never take a torch drive. Reaction-mass craft (the landers: 10 km/s
 * water or hydrogen) only.
 */
export function deckRefusal(ship: { airRating: string; fixedThrust: boolean; noLanding?: string | null; legs?: { foot: number; span: number } | null; belly: { foot: number; span: number }; noseTip: number }, f: Float): string | null {
  const name = f.def.name;
  if (ship.noLanding) return `${name}: ${ship.noLanding}`;
  if (f.rating === 'deep') {
    if (ship.airRating !== 'deep') return `${name} floats in a giant's deep air: only a tender is built to come down to it`;
  } else if (ship.airRating !== 'thick') return `${name} floats in thick air: she is not built for it. Take a lander (the Lighter)`;
  if (!ship.fixedThrust) return `${name} takes reaction-drive landers only: a torch drive's plume would burn the station's air and envelope. Take a lander (the Lighter)`;
  const z = sizeOf(ship), fit = f.stack.fit;
  if (z.height > fit.height) return `${name}'s decks are ${f.stack.clear} m apart, clear: room for a lander ${fit.height.toFixed(0)} m tall with the margins for sliding in under the deck above; she stands ${z.height.toFixed(0)} m`;
  if (z.width > fit.width) return `${name}'s landing spots and the openings between its lines take a lander ${fit.width.toFixed(0)} m across; she is ${z.width.toFixed(0)} m across`;
  return null;
}

/** Why a torch drive touching down on the deck is a disaster (a hand landing: the autopilot refuses before). */
export const TORCH_ON_DECK = 'brought a torch drive down onto the deck: its plume burned through the deck and the booms, and she fell';

// ---------------------------------------------------------------- the list

/** The floating stations of a list of body definitions, with their figures against their worlds there. */
export function floatsIn(defs: readonly BodyDef[], floats: readonly BodyDef[], landers: readonly LanderSize[] | ((rating: 'thick' | 'deep') => readonly LanderSize[]) = []): Float[] {
  const out: Float[] = [];
  for (const d of floats) {
    const base = defs.find((b) => b.id === d.parent);
    const ls = typeof landers === 'function' ? landers(d.float?.rating ?? 'thick') : landers;
    if (base) out.push(floatOf(d, base, defs.find((b) => b.id === base.parent)?.mu ?? 0, ls));
  }
  return out;
}
