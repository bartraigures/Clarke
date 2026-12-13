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
// deck and multiple balloons"). Several envelopes on a ring, tied by a truss
// ring at their centres, so losing one does not drop her (she sinks to where
// the rest hold her: Float.levelOneLost). The deck hangs on tethers from the
// truss ring's nodes, a few hundred metres below the envelopes, under the
// open middle of the ring: the column of sky over the deck is open, so a
// lander comes straight down onto it and goes straight up, her exhaust (10
// km/s steam) touching no envelope. A keep-out volume (margins round every
// envelope and tether: keepOutClearance) is respected by the autopilots: the
// landing's airbrake ends at a gate above its top (Aim.gate) and the terminal
// descent comes straight down the column; the climb rises straight up the
// column to the same height before it pitches over. The deck is held rigid
// to the cluster: its tethers are splayed (from the deck's rim out to the
// ring), which holds it sideways far more stiffly than a pendulum, so no
// sway is flown (Float.swayPeriod gives what a single-line pendulum of the
// tether's length would swing at, for scale).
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
  /** Deck: height of its surface over the mean radius, m, and its radius from the centre. */
  deckHeight: number;
  deckRadius: number;
  /** The deck as a landing site (positions in the DECK FRAME). */
  site: SurfaceSite;
  /**
   * The station's shape in its local axes (x east, y north, z up; origin on
   * its axis at the level): the envelopes' centres, the tethers (from the
   * truss ring's nodes to the deck's rim), the deck's centre.
   */
  shape: { envelopes: Vec3[]; tethers: [Vec3, Vec3][]; deck: Vec3 };
  /** Keep-out margins round envelopes and tethers, m (data). */
  keepOut: { envelope: number; tether: number };
  /**
   * The open column over the deck: from this height over the deck's surface
   * (the top of the keep-out volume, with 50 m to spare) down, a lander goes
   * straight up and down; the landing's airbrake gate (Aim.gate) and the
   * climb's straight rise are set to it.
   */
  gate: number;
  /** The open column's radius over the deck the landing keeps to below the gate, m (half the deck's radius). */
  column: number;
  /** The deck's sway, were it a pendulum on its tethers' length: period, s (not flown: the splayed tethers hold it; see the head of the file). */
  swayPeriod: number;
}

/** A point's clearance from a station's keep-out volume, m (negative: inside it), p in its local axes (Float.shape). */
export function keepOutClearance(f: Float, p: Vec3): number {
  let c = Infinity;
  const rEnv = f.envelope + f.keepOut.envelope;
  for (const e of f.shape.envelopes) c = Math.min(c, Math.hypot(p.x - e.x, p.y - e.y, p.z - e.z) - rEnv);
  for (const [a, b] of f.shape.tethers) {
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z, L2 = dx * dx + dy * dy + dz * dz;
    const k = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy + (p.z - a.z) * dz) / L2));
    c = Math.min(c, Math.hypot(p.x - a.x - k * dx, p.y - a.y - k * dy, p.z - a.z - k * dz) - f.keepOut.tether);
  }
  return c;
}

/** A position (relative to the body's centre, system axes, at time t) in the station's local axes, through its deck frame. */
export function toStation(view: Body, f: Float, r: Vec3, t: number): Vec3 {
  const fl = f.def.float!;
  const fr = pointFrame(view, fl.lat, fl.lon, view.def.radius + f.level, t);
  return toLocal(fr, r, vec3()).p;
}

const FLOATS = new Map<string, { base: BodyDef; f: Float }>();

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
export function floatOf(def: BodyDef, base: BodyDef, parentMu = 0): Float {
  const hit = FLOATS.get(def.id);
  if (hit && hit.base === base && hit.f.def === def) return hit.f;
  const fl = def.float;
  if (!fl) throw new Error(`${def.id} is not a floating station`);
  const air = airOf(base);
  if (!air) throw new Error(`${def.name}: ${base.name} has no air to float in`);
  const env = fl.envelopes, count = env.count, envelope = env.radius;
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
  // Shape, local axes: envelopes on the ring; truss nodes between them; tethers from the nodes to the deck's rim.
  const envelopes: Vec3[] = [], tethers: [Vec3, Vec3][] = [];
  const deckC = vec3(0, 0, -fl.deck.drop);
  for (let i = 0; i < count; i++) {
    const a = (i * TAU) / count, b = a + Math.PI / count;
    envelopes.push(vec3(env.ring * Math.cos(a), env.ring * Math.sin(a), 0));
    const node = env.ring * Math.cos(Math.PI / count);
    tethers.push([vec3(node * Math.cos(b), node * Math.sin(b), 0), vec3(fl.deck.radius * Math.cos(b), fl.deck.radius * Math.sin(b), deckC.z)]);
  }
  const gate = fl.deck.drop + envelope + fl.keepOut.envelope + 50;
  const tetherLen = Math.hypot(tethers[0][0].x - tethers[0][1].x, tethers[0][0].y - tethers[0][1].y, tethers[0][0].z - tethers[0][1].z);
  const dh = 10;
  const stiffness = -(restoring(air, volume, mass, level + dh) - restoring(air, volume, mass, level - dh)) / (2 * dh);
  const wind = zonalWind(air, level);
  const spin = bodyRate(base, parentMu);
  const sense = Math.sign(spin) || 1;
  const drift = (sense * wind) / (R + level);
  const rate = spin + drift;
  const deckHeight = level - fl.deck.drop;
  const deckRadius = R + deckHeight;
  const at = { lat: fl.lat, lon: fl.lon };
  const pads: Pad[] = fl.deck.pads.map((p) => ({ ...p }));
  const site: SurfaceSite = {
    id: def.id, name: def.name, body: base.id, lat: at.lat, lon: at.lon, groundRadius: deckRadius, pads,
    level: { reach: fl.deck.radius, fade: 0, apron: fl.deck.radius }, blurb: fl.blurb,
  };
  const f: Float = {
    def, body: base.id, air, gas: liftGasFor(air).gas, mass, envelope, count, volume, level, levelOneLost, marginOneLost,
    pressure: pressure(air, level), temperature: temperature(air, level), lift: liftDensity(air, level),
    margin, marginShare: margin / mass, stiffness, omega: Math.sqrt(Math.max(0, stiffness)),
    wind, drift, rate, period: Math.abs(TAU / drift), deckHeight, deckRadius: fl.deck.radius, site,
    shape: { envelopes, tethers, deck: deckC }, keepOut: { ...fl.keepOut }, gate, column: 0.5 * fl.deck.radius,
    swayPeriod: TAU * Math.sqrt(tetherLen / (base.mu / (R + deckHeight) ** 2)),
  };
  FLOATS.set(def.id, { base, f });
  return f;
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
 * The ground in the deck frame: the deck (its flat top, deckRadius round its
 * centre) and, everywhere else, the world's mean radius (no ship stands on
 * Venus's ground: touching it is judged in judgeDeck).
 */
export function deckGround(f: Float, R: number): Ground {
  const s = f.site, rDeck = s.groundRadius, reach = f.deckRadius;
  return (lat, lon) => {
    if (Math.abs(lat - s.lat) * D * rDeck > reach * 1.5) return R;
    return rangeBearing(s.lat, s.lon, lat, lon, rDeck).range <= reach ? rDeck : R;
  };
}

/** Above this height over the mean radius the ship looks for no ground (ship.ts): the deck's height plus the usual 30 km. */
export const groundCeiling = (b: Body, usual: number): number => usual + Math.max(0, deckOf(b)?.deckHeight ?? 0);

/**
 * A touchdown in a deck frame: on the deck, by the pad rules (surface.ts
 * classifyTouchdown: speeds against the deck, which stands still in its
 * frame), a gentle one off the pads but on the deck counting as down on the
 * deck; anywhere else she has met the world itself.
 */
export function judgeDeck(c: Contact, body: Body, gear: Gear = PACKET_GEAR): Touchdown {
  const f = deckOf(body)!;
  const s = f.site;
  const off = rangeBearing(s.lat, s.lon, c.lat, c.lon, s.groundRadius).range;
  if (off > f.deckRadius) {
    const why = landability(baseOf(body).def).reason;
    return { kind: 'crash', site: null, pad: null, damage: 1, impact: c.down, reason: `came down on ${baseOf(body).def.name} itself (${why})` };
  }
  if (off + gear.span > f.deckRadius) return { kind: 'crash', site: null, pad: null, damage: 1, impact: c.down, reason: `came down on the edge of ${s.name}'s deck and went over the side` };
  const td = classifyTouchdown(c, s.body, gear, [s]);
  if (td.kind === 'ground') return { ...td, site: s, reason: `down on the deck of ${s.name}` };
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
export function deckRefusal(ship: { airRating: string; fixedThrust: boolean; noLanding?: string | null }, f: Float): string | null {
  const name = f.def.name;
  if (ship.noLanding) return `${name}: ${ship.noLanding}`;
  if (ship.airRating !== 'thick') return `${name} floats in thick air: she is not built for it. Take a lander (the Lighter)`;
  if (!ship.fixedThrust) return `${name} takes reaction-drive landers only: a torch drive's plume would burn the station's air and envelope. Take a lander (the Lighter)`;
  return null;
}

/** Why a torch drive touching down on the deck is a disaster (a hand landing: the autopilot refuses before). */
export const TORCH_ON_DECK = 'brought a torch drive down onto the deck: its plume burned through the deck and the booms, and she fell';

// ---------------------------------------------------------------- the list

/** The floating stations of a list of body definitions, with their figures against their worlds there. */
export function floatsIn(defs: readonly BodyDef[], floats: readonly BodyDef[]): Float[] {
  const out: Float[] = [];
  for (const d of floats) {
    const base = defs.find((b) => b.id === d.parent);
    if (base) out.push(floatOf(d, base, defs.find((b) => b.id === base.parent)?.mu ?? 0));
  }
  return out;
}
