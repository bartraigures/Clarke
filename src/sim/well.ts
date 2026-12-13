// The well (docs/oceans.md stage O1): a shaft bored through an ocean world's
// ice shell from a surface base (the well head, a base of kind 'well') down to
// the under-ice station against the ice's underside. Pure geometry, the bell
// (the lift) and the places a player can be; no drawing. SI units; depths in m
// below the head's ground, positive down.
//
//   The shaft has three parts (ocean.ts waterline):
//     dry shaft:  head .. the hall's roof; lined, near vacuum; the bell runs
//                 at 15 m/s on linear motors (no rope: docs/oceans.md 3.3).
//     the hall:   a sealed 1 bar chamber where the water's surface is (the
//                 moon pool), over a turning basin wide and deep enough for
//                 a smack to pitch from the shaft's vertical to level and
//                 back: she is 32 m long and the bore 12 m across, so she
//                 rides the shaft nose up or nose down.
//     wet shaft:  the waterline .. the foot, full of sea water, heated;
//                 the bell at 5 m/s.
//   Under the foot the station's spheres sit beside the shaft's mouth, not
//   under it, so that the shaft stays open for a smack; the bell's rails
//   dogleg from the shaft's wall to the hub sphere's top lock.
//
//   The bell is moved along a speed-limit profile (accelerating and braking
//   at BELL.accel, slow through the hall's water surface) built once per
//   ride: where it is depends only on the time since it set off, so it is the
//   same at any warp.
import type { BodyDef, OceanRecord } from './sol';
import type { GeneratedSite } from './worldground';
import type { StationSite } from './trade';
import { BAR, columnPressure, freezingPoint, gravityOf, icePressure, shellAt, surfaceDensity, waterline as waterlineOf, wellHeatLoss, CALORIC_J_PER_KG, boreCost, surfaceTemp } from './ocean';

/** The bore, the hall and its basin (docs/oceans.md 3.2). */
export const WELL = {
  /** Bore, m across. */
  bore: 12,
  /** The hall's air, bar. */
  hallBar: 1,
  /** The hall: its roof over the water, length and width, m; moorings for smacks. */
  hall: { headroom: 20, length: 60, width: 30, moorings: 2 },
  /** The turning basin under the hall's water: radius and depth, m (a 32 m smack pitches through 90 deg in it). */
  basin: { radius: 20, depth: 40 },
  /** The bell stops this far above the water at the hall (its quay), m. */
  quay: 3,
};

/** The bell: speeds by zone and acceleration (docs/oceans.md 3.3). */
export const BELL = {
  /** In the dry shaft, m/s (deep mine hoists run 15-18, CHECK). */
  dry: 15,
  /** In water, m/s (drag). */
  wet: 5,
  /** Within `slowZone` m of the hall's water surface, m/s. */
  slow: 2,
  slowZone: 25,
  /** m/s^2, starting and stopping. */
  accel: 1,
  /** Car: across, tall (m); people; cargo (t). */
  diameter: 5, height: 8, people: 12, cargoT: 20,
};

/**
 * The under-ice station's design (docs/oceans.md 4): titanium spheres `r` m
 * in radius, built to SF times the ceiling pressure; each with `fitOut` t of
 * decks, plant and people. Spheres in a row east-west, `offset` m north of the
 * shaft's axis, their centres `drop` m under the ice (legs of truss to the ice
 * between); the hub (the bell's lock) in the middle.
 */
export const STATION = {
  spheres: 5,
  r: 4,
  spacing: 26,
  offset: 24,
  /** Was 14: legs of 18-22 m; 6 keeps the collars 13 m under the ice and the legs short (O6 round 2). */
  drop: 6,
  fitOut: 100,
  sf: 1.5,
  /** No thinner than this whatever the pressure, m (handling, fatigue, knocks). */
  minWall: 0.02,
  /** Titanium alloy: yield, Pa; density kg/m^3. */
  sigma: 830e6,
  rhoTi: 4500,
  /** A collar under sphere index k (not the hub): its mouth this far under the sphere's centre, m. */
  collarDrop: 7,
  collarsOn: [1, 3] as const,
  /**
   * What hangs on the spheres, m (render/ocean/station.ts draws it; sim/hydro.ts
   * stationSolids collides with it): modules between the spheres (radius, neck);
   * collar trunks and the collar's flange (radius, height over the mouth) with
   * its throat (radius, depth); the ring catwalk (this many radii under the
   * centre, deck width) and the south walk (out from a module); the legs
   * (the foot this far east and north of the centre, half-width as solid).
   */
  shape: {
    module: 2.8, neck: 1.45, trunk: 1.5,
    collarR: 2.9, collarH: 1.0, throatR: 1.86, throatH: 0.88,
    deck: -0.45, deckW: 1.3, walkOut: 0.8,
    legOut: [6.2, 5.4] as const, legR: 0.8,
  },
  /** The shallow dome its waste heat melts into the ceiling over it: radius, height, m. */
  dome: { radius: 80, height: 8 },
  /**
   * Waste heat, W. It must be dumped downwards, into water that carries it
   * away: all of it going up into the roof would melt about 25 m of ice a year
   * off the dome (UnderStation.meltPerYear; docs/oceans.md 4 said 5 cm, a
   * slip of a thousand).
   */
  wasteHeat: 5e6,
};

/** Docking at a collar or the moon pool: closer, slower and squarer than in space (water damps her). */
export const COLLAR_CAPTURE = { dist: 0.3, speed: 0.15, angleDeg: 4 };

export interface Collar {
  id: string;
  /** Mouth, m east and north of the shaft's axis, and depth below the head (it faces down). */
  east: number;
  north: number;
  depth: number;
}

export interface UnderStation {
  /** `${well id}-under`. */
  id: string;
  name: string;
  body: string;
  well: string;
  /** Sphere centres: east, north (m from the shaft's axis), depth below the head (m). */
  spheres: { east: number; north: number; depth: number; r: number }[];
  /** Sphere wall, m; one sphere's weight and what it displaces, t. */
  wall: number;
  sphereT: number;
  displaceT: number;
  /** Floats against the ice (legs in compression) or hangs from it (ties in tension). */
  mode: 'floats' | 'hangs';
  /** Net lift (+, floats) or weight (-) of the spheres in the water, t. */
  netT: number;
  collars: Collar[];
  /** Its yard builds and hires phorcyses (the submarine class, once 'smack') (docs/oceans.md 10.7: only here). */
  yard: readonly string[];
  /** Ice its waste heat would melt off the roof over it if all of it went up, m a year (so it is dumped downwards). */
  meltPerYear: number;
}

export interface Well {
  /** The head's site id (worldground.ts GeneratedSite.id), e.g. 'europa-b1'. */
  id: string;
  name: string;
  body: string;
  lat: number;
  lon: number;
  /** The head's ground, m from the body's centre. */
  groundRadius: number;
  /** The ice here, m; the bore, m across. */
  shell: number;
  bore: number;
  g: number;
  /** The hall's air, Pa; the water's surface in the hall (m below the head); the hall's roof; its quay; the basin's floor. */
  hallPa: number;
  waterline: number;
  hallRoof: number;
  quay: number;
  basinFloor: number;
  /** The shaft's foot (the ice's underside) and the pressure there, Pa (= the ice's weight). */
  foot: number;
  footPa: number;
  /** Lengths: dry shaft (head to hall roof), wet shaft (waterline to foot), m. */
  dry: number;
  wet: number;
  /** Where the bell stops: the head, the hall's quay, the station's hub. */
  stops: { head: number; hall: number; under: number };
  /** Heating the wet shaft: W, and caloric a day (kg). */
  heatW: number;
  caloricPerDay: number;
  /** Boring it with a 1 GW melt probe: days and caloric (kg). */
  bore1GW: { days: number; caloric: number };
  /** The water: at the foot, its freezing point (K) and density (kg/m^3). */
  Tb: number;
  rhoFoot: number;
  station: UnderStation;
  record: OceanRecord;
}

/** "Kedge Quay" -> "Kedge": the word a well's names are made from. */
const wordOf = (name: string): string => name.split(' ')[0];

/** The well under a well head (a GeneratedSite of kind 'well'), from the body's ocean record. */
export function wellOf(site: GeneratedSite, def: BodyDef, rec: OceanRecord, defs: readonly BodyDef[]): Well {
  const g = gravityOf(def);
  const shell = shellAt(rec, def.radius, site.lat, site.lon);
  const hallPa = WELL.hallBar * BAR;
  const wl = waterlineOf(rec, g, shell, hallPa);
  const footPa = icePressure(g, shell);
  const Ts = surfaceTemp(def, defs);
  const heatW = wellHeatLoss(shell, wl, WELL.bore, Ts, rec.Tb, 1);
  const cost = boreCost(shell, WELL.bore, Ts, rec.Tb);
  const id = site.id;
  const word = wordOf(site.name);
  // The station: sphere walls for the ceiling's pressure; floats or hangs.
  const S = STATION;
  const wall = Math.max(S.minWall, (footPa * S.r * S.sf) / (2 * S.sigma));
  const rOut = S.r + wall;
  const sphereT = (4 / 3) * Math.PI * (rOut ** 3 - S.r ** 3) * S.rhoTi / 1000 + S.fitOut;
  const rho = surfaceDensity(rec) * Math.exp(4.4e-10 * (footPa - BAR));
  const displaceT = ((4 / 3) * Math.PI * rOut ** 3 * rho) / 1000;
  const centre = shell + S.drop;
  const spheres = Array.from({ length: S.spheres }, (_, k) => ({ east: (k - (S.spheres - 1) / 2) * S.spacing, north: S.offset, depth: centre, r: S.r }));
  const collars: Collar[] = S.collarsOn.map((k, i) => ({ id: `C${i + 1}`, east: spheres[k].east, north: spheres[k].north, depth: centre + S.collarDrop }));
  const area = Math.PI * S.dome.radius ** 2;
  const station: UnderStation = {
    id: `${id}-under`, name: `${word} Under`, body: def.id, well: id,
    spheres, wall, sphereT, displaceT,
    mode: sphereT < displaceT ? 'floats' : 'hangs', netT: S.spheres * (displaceT - sphereT),
    collars, yard: ['phorcys'],
    meltPerYear: (S.wasteHeat * 3.156e7) / (334e3 * 917) / area,
  };
  return {
    id, name: site.name, body: def.id, lat: site.lat, lon: site.lon, groundRadius: site.groundRadius,
    shell, bore: WELL.bore, g, hallPa,
    waterline: wl, hallRoof: wl - WELL.hall.headroom, quay: wl - WELL.quay, basinFloor: wl + WELL.basin.depth,
    foot: shell, footPa,
    dry: wl - WELL.hall.headroom, wet: shell - wl,
    stops: { head: 0, hall: wl - WELL.quay, under: centre },
    heatW, caloricPerDay: (heatW * 86400) / CALORIC_J_PER_KG,
    bore1GW: { days: cost.days, caloric: cost.caloric },
    Tb: freezingPoint(footPa, rec.salinity), rhoFoot: rho,
    station, record: rec,
  };
}

/** Pressure outside at depth z (m below the head) in the well, Pa: near vacuum in the dry shaft, the hall's air, then the water column. Below the foot, the ocean's. */
export function wellPressure(w: Well, z: number): number {
  if (z < w.hallRoof) return 0;
  if (z <= w.waterline) return w.hallPa;
  return columnPressure(w.record, w.g, w.hallPa, z - w.waterline);
}

/** Which part of the well depth z is in. */
export function wellZone(w: Well, z: number): 'dry' | 'hall' | 'wet' | 'ocean' {
  if (z < w.hallRoof) return 'dry';
  if (z <= w.waterline) return 'hall';
  if (z <= w.foot) return 'wet';
  return 'ocean';
}

// ---------------------------------------------------------------- the bell

/** The bell's speed limit at depth z, m/s. */
export function bellLimit(w: Well, z: number): number {
  if (Math.abs(z - w.waterline) < BELL.slowZone) return BELL.slow;
  return z < w.waterline ? BELL.dry : BELL.wet;
}

/** A ride: depths and times along it (accelerating, braking, slowing through the hall's water). */
export interface Ride {
  from: number;
  to: number;
  /** Home time it set off, s. */
  t0: number;
  /** Seconds the ride takes. */
  T: number;
  z: Float64Array;
  v: Float64Array;
  t: Float64Array;
}

/** Plan a ride from depth z0 (moving at v0 m/s, + down) to z1, setting off at t0. */
export function planRide(w: Well, z0: number, z1: number, t0: number, v0 = 0): Ride {
  const L = Math.abs(z1 - z0), dir = z1 >= z0 ? 1 : -1;
  const n = Math.max(2, Math.min(40000, Math.ceil(L / 1) + 1));
  const dz = L / (n - 1), a = BELL.accel;
  const z = new Float64Array(n), v = new Float64Array(n), t = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    z[i] = z0 + dir * dz * i;
    v[i] = bellLimit(w, z[i]);
  }
  // Moving the other way at the start: it must stop first (handled as a start from rest; the bell's own brakes are quick).
  v[0] = Math.min(v[0], Math.max(0, dir * v0));
  for (let i = 1; i < n; i++) v[i] = Math.min(v[i], Math.sqrt(v[i - 1] ** 2 + 2 * a * dz));
  v[n - 1] = 0;
  for (let i = n - 2; i >= 0; i--) v[i] = Math.min(v[i], Math.sqrt(v[i + 1] ** 2 + 2 * a * dz));
  t[0] = 0;
  for (let i = 1; i < n; i++) {
    const s = v[i - 1] + v[i];
    t[i] = t[i - 1] + (s > 0 ? (2 * dz) / s : 0);
  }
  return { from: z0, to: z1, t0, T: L > 0 ? t[n - 1] : 0, z, v, t };
}

/** Where a ride has the bell at home time `now`: depth, speed (+ down), done. Exact within each step (constant acceleration). */
export function rideAt(r: Ride, now: number): { z: number; v: number; done: boolean } {
  const tau = now - r.t0;
  if (tau <= 0) return { z: r.from, v: 0, done: false };
  if (tau >= r.T) return { z: r.to, v: 0, done: true };
  const dir = r.to >= r.from ? 1 : -1;
  let lo = 0, hi = r.t.length - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (r.t[m] <= tau) lo = m;
    else hi = m;
  }
  const dt = r.t[hi] - r.t[lo], s = tau - r.t[lo];
  const acc = dt > 0 ? (r.v[hi] - r.v[lo]) / dt : 0;
  const along = r.v[lo] * s + 0.5 * acc * s * s;
  return { z: r.z[lo] + dir * along, v: dir * (r.v[lo] + acc * s), done: false };
}

/** The bell's state: at rest at `z`, or on a ride. */
export interface Bell {
  z: number;
  ride: Ride | null;
}

export const newBell = (w: Well): Bell => ({ z: w.stops.head, ride: null });

/** The bell now (and settles a finished ride). */
export function bellNow(w: Well, b: Bell, now: number): { z: number; v: number; moving: boolean; zone: ReturnType<typeof wellZone>; outsideBar: number; eta: number } {
  if (b.ride) {
    const s = rideAt(b.ride, now);
    if (s.done) {
      b.z = b.ride.to;
      b.ride = null;
    } else return { z: s.z, v: s.v, moving: true, zone: wellZone(w, s.z), outsideBar: wellPressure(w, s.z) / BAR, eta: b.ride.t0 + b.ride.T - now };
  }
  return { z: b.z, v: 0, moving: false, zone: wellZone(w, b.z), outsideBar: wellPressure(w, b.z) / BAR, eta: 0 };
}

/** Send the bell to a stop or a depth (m), from wherever it is now (also mid-ride: it carries on from there). */
export function bellGo(w: Well, b: Bell, to: keyof Well['stops'] | number, now: number): Ride {
  const s = bellNow(w, b, now);
  const z1 = typeof to === 'number' ? Math.max(0, Math.min(w.stops.under, to)) : w.stops[to];
  b.ride = planRide(w, s.z, z1, now, s.v);
  b.z = s.z;
  return b.ride;
}

/** Stop the bell by hand: it brakes to a stand at once (at BELL.accel). */
export function bellStop(w: Well, b: Bell, now: number): Ride | null {
  const s = bellNow(w, b, now);
  if (!s.moving) return null;
  const stopAt = s.z + Math.sign(s.v) * (s.v * s.v) / (2 * BELL.accel);
  b.ride = planRide(w, s.z, Math.max(0, Math.min(w.stops.under, stopAt)), now, s.v);
  b.z = s.z;
  return b.ride;
}

/** How long the bell takes between two stops, s. */
export const rideTime = (w: Well, from: keyof Well['stops'], to: keyof Well['stops']): number => planRide(w, w.stops[from], w.stops[to], 0).T;

// ---------------------------------------------------------------- markets

/** What a well head and its under-ice station lean to (trade.ts StationSite.affinity): water pumped up the well is cheap; specimens come up from below; provisions come in. */
export const WELL_HEAD_BIAS: Partial<Record<string, number>> = { water: 0.8, caloric: 0.2, specimens: 0.3, food: -0.3, medicines: -0.2, machinery: -0.2 };
export const UNDER_BIAS: Partial<Record<string, number>> = { specimens: 0.9, water: 0.7, food: -0.6, medicines: -0.5, machinery: -0.4, instruments: -0.4 };

/** The under-ice station as a trade.ts market (its own; trade happens there once a smack or the bell is there). */
export function underMarket(w: Well, defs: readonly BodyDef[], star?: { index: number; pc: number | null }): StationSite {
  return {
    id: w.station.id,
    name: w.station.name,
    system: star ? `s${star.index}` : 'sol',
    distancePc: star ? star.pc ?? 30 : 0,
    parent: defs.find((d) => d.id === w.body),
    carrier: false,
    affinity: UNDER_BIAS,
  };
}
