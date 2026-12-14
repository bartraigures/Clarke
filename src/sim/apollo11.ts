// Tranquility Base, the Apollo 11 landing site, as it is now: the descent
// stage of the lunar module Eagle standing where it landed on 20 July 1969,
// the ascent stage gone (it left on 21 July), the flag lying where the ascent
// engine's exhaust knocked it over, bleached white; the experiments, the
// television camera and everything thrown out of the cabin before lift-off;
// Little West crater; the boot prints. Pure data and maths, DOM-free: the
// physics (the crater in the ground), the landing autopilot (the keep-out
// zone), the tests and render/apollo11.ts all read this one file.
//
// FRAME
//   Offsets are metres east (x) and north (y) of the centre of the descent
//   stage, on the tangent plane at the site's ground (radius R_SITE; a point
//   maps to latitude and longitude by surface.ts offsetLatLon). Bearings are
//   degrees from north towards east.
//
// POSITIONS AND THEIR SOURCES
//   Descent stage   0.67416 N, 23.47314 E. LROC "Spacecraft related
//                   coordinates, 2016 update" (lroc.asu.edu/images/938),
//                   from Wagner et al., "Coordinates of anthropogenic
//                   features on the Moon", Icarus 283 (2017) 92-103; mean of
//                   several NAC images, mean Earth/polar axis frame, quoted
//                   +-0.3 m (+-15 m absolute); elevation -1926 m (GLD100).
//   Yaw             The forward hatch, ladder and +Z leg face west, turned
//                   13.3 deg anticlockwise seen from above (towards south):
//                   +Z points to bearing 256.7, +Y (north leg) to 346.7. ALSJ
//                   "Apollo 11 photogrammetry" (apollojournals.org/alsj/a11/
//                   a11Photogrammetry.html): "LM rotated 13.3 deg
//                   counterclockwise"; the flag's rod "37.3 deg right of the
//                   pad axis" points 24 deg south of east.
//   LRRR            0.67337 N, 23.47293 E: lunar laser ranging solution as
//                   listed by the ALSJ landing-site coordinates page
//                   (alsjcoords). (-6.4, -24.0): 24.8 m at bearing 195.
//   PSEP            0.67322 N, 23.47315 E: LROC 2016 update (as the LM).
//                   (+0.3, -28.5). (ALSJ photogrammetry: boulder gt11 "less
//                   than 2 m north of the PSEP, about 25.5 m from LM centre to
//                   the south"; C48 "less than 2 m east of the PSEP, 27 m".)
//                   The ALSJ also has the PSEP about 7.5 m beyond the LRRR as
//                   seen from the TV camera; the LROC figure is kept.
//   Flag            10.7 m from the LM centre, 7.8 m from the +Y footpad's
//                   centre, 14.3 m from the TV tripod (ALSJ photogrammetry):
//                   with the +Y pad 4.25 m out at bearing 346.7 that puts it
//                   at bearing 308.7, (-8.35, +6.69). Staff 2.35 m (18 cm in
//                   the ground when planted), cloth 3 x 5 ft. Knocked flat by
//                   the ascent stage's exhaust ("I saw the flag fall",
//                   Aldrin); laid here pointing away from the LM.
//   TV camera       About 18 m north-west of the LM (ALSJ video page);
//                   photogrammetry: boulder f "31 m from the center of the LM
//                   and only 10 m west of the TV camera", the LRRR "40 meters
//                   from the TV camera", 14.3 m from the flag. A compromise of
//                   those: (-12.5, +19.0), 22.7 m at bearing 327.
//   TV cable        30 m (100 ft) from the MESA to the camera, lying in loops.
//   MESA            Quadrant 4, between the +Z and +Y legs (north-west face),
//                   left of the ladder as seen from in front; left lowered.
//   SEQ bay         Quadrant 2, between -Z and -Y (south-east face): "Pan 4,
//                   20 m SE of the SEQ bay" (ALSJ). Door left open.
//   Little West     About 33 m across, about 60 m east of the LM (ALSJ
//                   a11LM2LWC; Wikipedia gives 30 m). Centre taken at
//                   (+60, -3), 4.0 m deep, 0.7 m rim: not measured (depth by
//                   the usual depth/diameter of a fresh-ish small crater).
//   Armstrong's run From near the LRRR (ALSJ, Cruickshank 2009: "Neil began
//                   his run from the vicinity of the LRRR") east to Little
//                   West's west rim and back along the same path.
//   Double Crater   "Pan 2, 10 m W of ladder footpad, Double Crater rim"
//                   (ALSJ): two small overlapping craters just west of that
//                   point, sizes estimated.
//   Discarded items PLSS x2, lunar overshoes x2 pairs, armrests x4, jettison
//                   bags x2 (urine collection assemblies, emesis bags, waste),
//                   the small packet of memorial items: thrown out of the
//                   hatch before lift-off, so a few metres in front of the
//                   ladder; exact places not recorded: arranged by hand.
//   ALSCC           The stereo close-up camera, which Armstrong picked up by
//                   the LRRR for his run; its film came home, the camera
//                   stayed: placed by the LRRR (estimate).
//   SWC staff       The solar wind sheet was rolled up and taken home; its
//                   staff is taken to have stayed, standing, at (+3.5, +8.5)
//                   (position estimated).
//   Foil scraps     Ascent-stage exhaust tore insulation off the descent
//                   stage; LROC shows a piece about 120 m from the LM.
//
// THE GROUND
//   Little West and Double Crater are pressed into the physics' ground
//   (siteRelief, added by landings.ts heightMapGround): a ship flown into
//   Little West by hand meets its walls. Within SITE_DISC of DISC_CENTRE
//   render/apollo11.ts draws the ground from the physics at 1 m (the 20 m
//   lattice cannot show a 33 m crater), with the blast zone and the trodden
//   ground's albedo, and the boot prints.
//
// PROTECTION
//   Nothing is refused (owner, 2026-12-14): the landing autopilot warns when
//   it is given an aim within KEEP_OUT of the descent stage (heritageCaution),
//   and the landing display warns inside it (heritageNear).
import { enu, fixedDir, offsetLatLon, rangeBearing, type Ground } from './surface';

const D = Math.PI / 180;

/** The descent stage of Eagle (LROC / Wagner et al. 2017). */
export const EAGLE = { lat: 0.67416, lon: 23.47314 } as const;
/** The Moon's mean radius as the game has it (sol.ts), m. */
export const MOON_R = 1737400;
/** The site's ground radius (LROC elevation -1926 m), for turning offsets into latitude and longitude. */
export const R_SITE = MOON_R - 1926;
/** Bearing of the LM's +Z axis (forward hatch, ladder, the leg without a probe), deg. */
export const FORWARD_BEARING = 256.7;
/** The protected zone round the descent stage, m. */
export const KEEP_OUT = 2000;
/** Name for messages. */
export const SITE_NAME = 'Tranquility Base';

/** The disc of ground drawn finely (render/apollo11.ts) and kept clear of generated rocks: centre (x, y) and radius, m. */
export const DISC_CENTRE = { x: 20, y: -4 } as const;
export const SITE_DISC = 100;

// ---------- frame ----------

/** Latitude and longitude of a site offset (x east, y north, m). */
export function siteLatLon(x: number, y: number): { lat: number; lon: number } {
  return offsetLatLon(EAGLE.lat, EAGLE.lon, x, y, R_SITE);
}

/** The site offset of a latitude and longitude (the exact inverse of siteLatLon). */
export function siteXY(lat: number, lon: number): { x: number; y: number } {
  const f = enu(EAGLE.lat, EAGLE.lon), d = fixedDir(lat, lon);
  const c = d.x * f.up.x + d.y * f.up.y + d.z * f.up.z;
  const t = R_SITE / c;
  return { x: t * (d.x * f.east.x + d.y * f.east.y + d.z * f.east.z), y: t * (d.x * f.north.x + d.y * f.north.y + d.z * f.north.z) };
}

/** A local frame on the Moon: east, north, up at (lat, lon), origin at radius r. */
export interface LocalFrame {
  lat: number;
  lon: number;
  r: number;
}

/** A body-fixed point (lat, lon, radius) in a local frame's axes, m (as surface.ts pointFrame places a model). */
export function localIn(f: LocalFrame, lat: number, lon: number, radius: number): [number, number, number] {
  const a = enu(f.lat, f.lon), d = fixedDir(lat, lon);
  const px = d.x * radius - a.up.x * f.r, py = d.y * radius - a.up.y * f.r, pz = d.z * radius - a.up.z * f.r;
  return [
    px * a.east.x + py * a.east.y + pz * a.east.z,
    px * a.north.x + py * a.north.y + pz * a.north.z,
    px * a.up.x + py * a.up.y + pz * a.up.z,
  ];
}

/**
 * The hardware's frame: east, north, up at the descent stage, origin on the
 * ground under its centre. `groundZ(x, y)` is the ground's height in it at
 * local (x, y) (taken along the radial through the tangent-plane point).
 */
export function siteFrameOn(ground: Ground): { frame: LocalFrame; groundZ: (x: number, y: number) => number } {
  const r0 = ground(EAGLE.lat, EAGLE.lon);
  const frame: LocalFrame = { lat: EAGLE.lat, lon: EAGLE.lon, r: r0 };
  const groundZ = (x: number, y: number) => {
    const ll = offsetLatLon(EAGLE.lat, EAGLE.lon, x, y, r0);
    return localIn(frame, ll.lat, ll.lon, ground(ll.lat, ll.lon))[2];
  };
  return { frame, groundZ };
}

// ---------- the ground: craters ----------

export interface Crater {
  name: string;
  x: number;
  y: number;
  /** Rim radius, m. */
  radius: number;
  /** Floor below the surrounding ground, m. */
  depth: number;
  /** Rim crest above it, m. */
  rim: number;
}

export const LITTLE_WEST: Crater = { name: 'Little West', x: 60, y: -3, radius: 16.5, depth: 4.0, rim: 0.7 };
export const CRATERS: readonly Crater[] = [
  LITTLE_WEST,
  { name: 'Double Crater (east bowl)', x: -17.6, y: -1.0, radius: 3.5, depth: 0.7, rim: 0.15 },
  { name: 'Double Crater (north bowl)', x: -18.6, y: 4.0, radius: 3.0, depth: 0.55, rim: 0.12 },
];

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Height of a crater's relief at distance r from its centre, m: a parabolic bowl to a sharp rim, the ejecta falling away outside, nothing past 2.6 radii. */
export function craterHeight(c: Crater, r: number): number {
  const x = r / c.radius;
  if (x < 1) return -c.depth + (c.depth + c.rim) * x * x;
  if (x >= 2.6) return 0;
  return c.rim * Math.exp(-2.2 * (x - 1)) * (1 - smoothstep(1.8, 2.6, x));
}

/** How far round the site the relief reaches, deg (a quick rejection for the physics). */
const RELIEF_REACH = (100 + 2.6 * LITTLE_WEST.radius) / R_SITE / D * 1.5;

/** The site's craters at (lat, lon), m to add to the ground radius (0 away from them). */
export function siteRelief(lat: number, lon: number): number {
  if (Math.abs(lat - EAGLE.lat) > RELIEF_REACH || Math.abs(lon - EAGLE.lon) > RELIEF_REACH) return 0;
  const p = siteXY(lat, lon);
  let h = 0;
  for (const c of CRATERS) {
    const r = Math.hypot(p.x - c.x, p.y - c.y);
    if (r < 2.6 * c.radius) h += craterHeight(c, r);
  }
  return h;
}

/** A ground with the site's craters pressed in (the Moon's; any other body's is returned as it is). */
export function withSite(bodyId: string, ground: Ground): Ground {
  if (bodyId !== 'moon') return ground;
  return (lat, lon) => ground(lat, lon) + siteRelief(lat, lon);
}

/** Inside the finely drawn disc (generated rocks are kept out of it: they would sit on the lattice, not on the craters). */
export function inSiteDisc(bodyId: string, lat: number, lon: number, margin = 0): boolean {
  if (bodyId !== 'moon') return false;
  if (Math.abs(lat - EAGLE.lat) > RELIEF_REACH * 3 || Math.abs(lon - EAGLE.lon) > RELIEF_REACH * 3) return false;
  const p = siteXY(lat, lon);
  return Math.hypot(p.x - DISC_CENTRE.x, p.y - DISC_CENTRE.y) < SITE_DISC + margin;
}

// ---------- protection ----------

/** Range and bearing from the descent stage, m and deg. */
export const fromEagle = (lat: number, lon: number) => rangeBearing(EAGLE.lat, EAGLE.lon, lat, lon, R_SITE);

/** The warning for a landing aimed within KEEP_OUT of the descent stage (the autopilot still flies it), or null. */
export function heritageCaution(bodyId: string, lat: number, lon: number): string | null {
  if (bodyId !== 'moon') return null;
  const { range } = fromEagle(lat, lon);
  if (range >= KEEP_OUT) return null;
  return `Warning: landing ${range < 1000 ? `${range.toFixed(0)} m` : `${(range / 1000).toFixed(2)} km`} from Eagle's descent stage, inside ${SITE_NAME}'s ` +
    `${KEEP_OUT / 1000} km heritage zone. Her blast will scour the site, and she can come down on the hardware.`;
}

/** Near the site (within the keep-out): range and bearing to the descent stage, for the landing display. */
export function heritageNear(bodyId: string, lat: number, lon: number): { range: number; bearing: number } | null {
  if (bodyId !== 'moon') return null;
  if (Math.abs(lat - EAGLE.lat) > 1 || Math.abs(lon - EAGLE.lon) > 1) return null;
  const { range, bearing } = fromEagle(lat, lon);
  if (range >= KEEP_OUT) return null;
  // Bearing from her to the descent stage.
  return { range, bearing: (bearing + 180) % 360 };
}

/** Touching down on the hardware itself: the descent stage (her feet span about 16 m). */
export function heritageObstacle(bodyId: string, lat: number, lon: number): string | null {
  if (bodyId !== 'moon') return null;
  if (Math.abs(lat - EAGLE.lat) > 0.01 || Math.abs(lon - EAGLE.lon) > 0.01) return null;
  return fromEagle(lat, lon).range < 12 ? "Eagle's descent stage" : null;
}

// ---------- the descent stage ----------

/** Figures of the descent stage (LM-5), m. Apollo news reference / LM fact sheets: 4.22 m across the body, 3.23 m tall, 9.45 m over the footpads. */
export const LM = {
  /** Footpad centres from the vertical axis. */
  padRadius: 4.25,
  /** Footpad diameter (37 in). */
  padDiameter: 0.94,
  /** How far the pads pressed into the regolith (Apollo 11: 1 to 3 in). */
  padSink: 0.03,
  /** Body: across the flats, its bottom and top deck above the ground. */
  bodyAcross: 4.22,
  bodyBottom: 1.45,
  deck: 3.15,
  /** Descent engine nozzle exit: height above ground and diameter (54 in). */
  nozzleExit: 0.55,
  nozzleDiameter: 1.37,
  /** Lunar-surface sensing probes (68 in) on the -Z, +Y and -Y legs; none on +Z, so the crew could not trip on it. */
  probeLength: 1.73,
  probeLegs: ['-Z', '+Y', '-Y'] as const,
};

/** The four legs: name and bearing. */
export function legBearings(): { leg: '+Z' | '-Z' | '+Y' | '-Y'; bearing: number }[] {
  const f = FORWARD_BEARING;
  return [
    { leg: '+Z', bearing: f },
    { leg: '+Y', bearing: (f + 90) % 360 },
    { leg: '-Z', bearing: (f + 180) % 360 },
    { leg: '-Y', bearing: (f + 270) % 360 },
  ];
}

/** A point `range` m out at `bearing` from (x, y). */
export function out(bearing: number, range: number, x = 0, y = 0): { x: number; y: number } {
  return { x: x + range * Math.sin(bearing * D), y: y + range * Math.cos(bearing * D) };
}

/** Footpad centres. */
export const footpads = () => legBearings().map((l) => ({ leg: l.leg, ...out(l.bearing, LM.padRadius) }));

// ---------- the objects ----------

export type ObjectKind =
  | 'descent-stage' | 'flag' | 'psep' | 'lrrr' | 'tv' | 'plss' | 'overshoe' | 'bag' | 'armrest' | 'packet' | 'alscc' | 'swc-staff' | 'scrap';

export interface SiteObject {
  id: string;
  name: string;
  kind: ObjectKind;
  /** Where it stands, m east and north of the descent stage's centre. */
  x: number;
  y: number;
  /** Which way it faces (its own +x), bearing, deg. */
  heading: number;
  /** Points it rests on, m in its own frame (x forward along `heading`, y to its left), at its foot level. */
  contacts: [number, number][];
  /** Lies on its side, tipped over or folded: the renderer's hint. */
  lying?: boolean;
  /** Small things are drawn only from near by. */
  small?: boolean;
  source: string;
}

const box4 = (a: number, b: number): [number, number][] => [[-a, -b], [a, -b], [a, b], [-a, b]];

const flagBase = out(308.7, 10.7);
/** The site's hardware and everything left there. */
export const OBJECTS: readonly SiteObject[] = [
  {
    id: 'descent-stage', name: "Eagle's descent stage", kind: 'descent-stage', x: 0, y: 0, heading: FORWARD_BEARING,
    // Its pads, in its own frame (x along +Z, y to its left = -Y).
    contacts: [[LM.padRadius, 0], [0, -LM.padRadius], [-LM.padRadius, 0], [0, LM.padRadius]],
    source: 'LROC 2016 coordinates (Wagner et al. 2017): 0.67416 N, 23.47314 E; yaw from ALSJ photogrammetry (13.3 deg)',
  },
  {
    id: 'flag', name: 'The flag, knocked flat by the ascent engine and bleached white', kind: 'flag', ...flagBase, heading: 308.7, lying: true,
    contacts: [[0, 0], [0.8, 0], [1.6, 0], [2.3, 0]],
    source: 'ALSJ photogrammetry: 10.7 m from LM centre, 7.8 m from the +Y footpad',
  },
  {
    id: 'psep', name: 'Passive Seismic Experiment Package', kind: 'psep', x: 0.3, y: -28.5, heading: 90,
    contacts: box4(0.28, 0.28),
    source: 'LROC 2016 coordinates: 0.67322 N, 23.47315 E',
  },
  {
    id: 'lrrr', name: 'Laser Ranging Retroreflector', kind: 'lrrr', x: -6.4, y: -24.0, heading: 270,
    contacts: box4(0.33, 0.33),
    source: 'Laser-ranging solution, ALSJ landing-site coordinates: 0.67337 N, 23.47293 E',
  },
  {
    id: 'tv', name: 'Television camera on its tripod', kind: 'tv', x: -12.5, y: 19.0, heading: 150,
    contacts: [[0.45, 0], [-0.225, 0.39], [-0.225, -0.39]],
    source: 'ALSJ: about 18 m north-west (video page); photogrammetry: 14.3 m from the flag, 40 m from the LRRR',
  },
  {
    id: 'plss-1', name: 'Portable life support system (Armstrong)', kind: 'plss', x: -7.2, y: -2.6, heading: 200, lying: true,
    contacts: box4(0.33, 0.23), small: true, source: 'Thrown out of the hatch before lift-off; place estimated',
  },
  {
    id: 'plss-2', name: 'Portable life support system (Aldrin)', kind: 'plss', x: -8.6, y: 0.4, heading: 115, lying: true,
    contacts: box4(0.33, 0.23), small: true, source: 'Thrown out of the hatch before lift-off; place estimated',
  },
  ...([[-6.3, -3.6, 30], [-6.6, -4.0, 75], [-7.9, -1.3, 160], [-8.2, -1.0, 210]] as const).map(([x, y, h], i): SiteObject => ({
    id: `overshoe-${i + 1}`, name: `Lunar overshoe (${i < 2 ? 'Armstrong' : 'Aldrin'})`, kind: 'overshoe', x, y, heading: h, lying: true,
    contacts: box4(0.16, 0.07), small: true, source: 'Thrown out before lift-off; place estimated',
  })),
  ...([[-6.0, 1.6, 40], [-9.3, -2.7, 290]] as const).map(([x, y, h], i): SiteObject => ({
    id: `bag-${i + 1}`, name: i === 0 ? 'Jettison bag (waste, urine collection assemblies)' : 'Jettison bag (emesis bags, food waste)', kind: 'bag', x, y, heading: h, lying: true,
    contacts: box4(0.25, 0.15), small: true, source: 'Thrown out before lift-off; place estimated',
  })),
  ...([[-5.6, 0.3, 10], [-6.9, 0.9, 95], [-7.4, -3.4, 140], [-9.8, -0.6, 60]] as const).map(([x, y, h], i): SiteObject => ({
    id: `armrest-${i + 1}`, name: 'Cabin armrest', kind: 'armrest', x, y, heading: h, lying: true,
    contacts: box4(0.15, 0.03), small: true, source: 'Thrown out before lift-off to save weight; place estimated',
  })),
  {
    id: 'packet', name: 'Memorial packet (Apollo 1 patch, medals, olive branch, goodwill disc)', kind: 'packet', x: -5.3, y: -1.9, heading: 20, lying: true,
    contacts: box4(0.08, 0.05), small: true, source: 'Tossed down by Aldrin at the foot of the ladder; place estimated',
  },
  {
    id: 'alscc', name: 'Stereo close-up camera', kind: 'alscc', x: -8.4, y: -21.6, heading: 80, lying: false,
    contacts: [[0.12, 0.1], [0.12, -0.1], [-0.12, 0]], small: true, source: 'Picked up by the LRRR for the run to Little West, left there; place estimated',
  },
  {
    id: 'swc-staff', name: 'Solar wind experiment staff (the sheet went home)', kind: 'swc-staff', x: 3.5, y: 8.5, heading: 90,
    contacts: [[0, 0]], small: true, source: 'Position estimated',
  },
  ...([[22, 14, 10], [-31, -12, 120], [14, -45, 300], [-48, 30, 200], [70, 38, 45], [-75, -55, 90], [5, 82, 160], [88, -40, 250]] as const).map(([x, y, h], i): SiteObject => ({
    id: `scrap-${i + 1}`, name: 'Scrap of insulation foil', kind: 'scrap', x, y, heading: h, lying: true,
    contacts: box4(0.15, 0.1), small: true, source: 'Blown off by the ascent engine (LROC shows one 120 m out); places invented',
  })),
];

export const objectById = (id: string) => OBJECTS.find((o) => o.id === id);

/** A pose on the ground: origin (local frame), heading, and up (the normal of the plane through its contacts). */
export interface Pose {
  x: number;
  y: number;
  z: number;
  heading: number;
  up: [number, number, number];
  /** Contacts in the local frame, where the pose puts them. */
  contacts: [number, number, number][];
}

/** A contact's offset in local (east, north) for an object's heading. */
export function rotate(heading: number, cx: number, cy: number): [number, number] {
  // Own x along the heading (east sin h, north cos h); own y to its left.
  const s = Math.sin(heading * D), c = Math.cos(heading * D);
  return [cx * s - cy * c, cx * c + cy * s];
}

/** The ground's slope (dz/dx, dz/dy) at (x, y), over 0.3 m either way. */
export function slopeAt(groundZ: (x: number, y: number) => number, x: number, y: number, s = 0.3): [number, number] {
  return [(groundZ(x + s, y) - groundZ(x - s, y)) / (2 * s), (groundZ(x, y + s) - groundZ(x, y - s)) / (2 * s)];
}

/**
 * Set an object on the ground: its contacts meet it (least-squares plane
 * through the ground under them; one contact: the ground's own slope), less
 * `sink` (feet pressed in).
 */
export function seat(obj: SiteObject, groundZ: (x: number, y: number) => number, sink = 0): Pose {
  const pts = obj.contacts.map(([cx, cy]) => {
    const [dx, dy] = rotate(obj.heading, cx, cy);
    return [obj.x + dx, obj.y + dy, groundZ(obj.x + dx, obj.y + dy)] as [number, number, number];
  });
  let b = 0, c = 0, a: number;
  if (pts.length >= 3) {
    // z = a + b (x - x0) + c (y - y0), least squares.
    let sxx = 0, sxy = 0, syy = 0, sxz = 0, syz = 0, mz = 0;
    for (const p of pts) mz += p[2];
    mz /= pts.length;
    const mx = pts.reduce((s, p) => s + p[0], 0) / pts.length, my = pts.reduce((s, p) => s + p[1], 0) / pts.length;
    for (const p of pts) {
      const dx = p[0] - mx, dy = p[1] - my, dz = p[2] - mz;
      sxx += dx * dx; sxy += dx * dy; syy += dy * dy; sxz += dx * dz; syz += dy * dz;
    }
    const det = sxx * syy - sxy * sxy;
    if (det > 1e-6 * (sxx + syy) ** 2) {
      b = (sxz * syy - syz * sxy) / det;
      c = (syz * sxx - sxz * sxy) / det;
    } else {
      // Contacts in a line (a staff lying down): the ground's own slope, the height through them.
      [b, c] = slopeAt(groundZ, mx, my);
    }
    a = mz + b * (obj.x - mx) + c * (obj.y - my);
  } else {
    [b, c] = slopeAt(groundZ, obj.x, obj.y);
    a = groundZ(obj.x, obj.y);
  }
  const n = Math.hypot(b, c, 1);
  const z = a - sink;
  return {
    x: obj.x, y: obj.y, z, heading: obj.heading, up: [-b / n, -c / n, 1 / n],
    contacts: pts.map((p) => [p[0], p[1], z + b * (p[0] - obj.x) + c * (p[1] - obj.y)]),
  };
}

// ---------- boot prints ----------

export interface Print {
  x: number;
  y: number;
  /** Toe direction, bearing, deg. */
  heading: number;
}

/** A boot print's size: the overshoe sole, 33 by 15 cm (ALSJ photogrammetry). */
export const SOLE = { length: 0.33, width: 0.15 };

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Places along which they walked (polylines, m), with their stride (m between successive prints) and passes. */
export const WALKS: readonly { name: string; path: [number, number][]; stride: number; passes: number }[] = [
  { name: 'ladder to the TV camera (carrying it out, and back)', path: [[-5.0, -0.6], [-6.5, 4], [-9, 10], [-12.0, 18.4]], stride: 0.75, passes: 3 },
  { name: 'ladder to the flag', path: [[-4.8, 0.4], [-6.8, 4.2], [-8.0, 6.3]], stride: 0.7, passes: 3 },
  { name: 'MESA to the solar wind staff', path: [[-2.6, 3.0], [0.4, 6.0], [3.2, 8.1]], stride: 0.7, passes: 2 },
  { name: 'SEQ bay to the experiments (carrying the PSEP and LRRR south)', path: [[3.2, -2.4], [2.6, -9], [0.5, -17], [-3.5, -22.0], [-6.0, -23.6]], stride: 0.7, passes: 4 },
  { name: 'LRRR to the PSEP', path: [[-6.0, -24.2], [-3.0, -26.4], [0.0, -28.0]], stride: 0.65, passes: 3 },
  { name: "Armstrong's run to Little West", path: [[-6.0, -23.0], [5, -18], [20, -12], [33, -8], [42.5, -6.0]], stride: 1.5, passes: 2 },
  { name: 'to Pan 4, south-east of the SEQ bay', path: [[3.5, -2.5], [10, -9], [16.6, -15.3]], stride: 0.8, passes: 2 },
  { name: 'to Pan 2, on the rim of Double Crater', path: [[-5.0, -1.0], [-9.5, -1.0], [-13.6, -1.1]], stride: 0.75, passes: 2 },
  { name: 'to Pan 3, north of the +Y footpad', path: [[-1.0, 4.2], [-1.0, 9], [-1.0, 13.6]], stride: 0.75, passes: 2 },
  { name: 'round the descent stage (inspection)', path: [[-5.2, -1.5], [-3.5, -4.5], [0, -5.6], [3.6, -4.2], [5.4, 0], [3.8, 4.2], [0, 5.6], [-3.6, 4.0], [-5.2, 1.0]], stride: 0.7, passes: 2 },
];

/** Ground worked over, prints in all directions: centre, radius, how many. */
export const TRAMPLED: readonly { name: string; x: number; y: number; r: number; n: number }[] = [
  { name: 'foot of the ladder', x: -5.4, y: -1.0, r: 2.4, n: 170 },
  { name: 'at the MESA (TV, bulk sample)', x: -3.6, y: 2.4, r: 2.2, n: 140 },
  { name: 'the contingency sample', x: -7.2, y: -3.0, r: 1.2, n: 25 },
  { name: 'at the flag', x: flagBase.x, y: flagBase.y, r: 1.6, n: 45 },
  { name: 'at the SWC staff', x: 3.5, y: 8.5, r: 1.2, n: 30 },
  { name: 'at the TV camera', x: -12.5, y: 19.0, r: 1.5, n: 30 },
  { name: 'at the SEQ bay', x: 3.6, y: -2.6, r: 2.0, n: 90 },
  { name: 'at the PSEP (levelling it)', x: 0.3, y: -28.5, r: 2.4, n: 100 },
  { name: 'at the LRRR', x: -6.4, y: -24.0, r: 2.0, n: 70 },
  { name: 'Pan 2', x: -14.1, y: -1.0, r: 0.8, n: 22 },
  { name: 'Pan 3', x: -1.0, y: 14.2, r: 0.8, n: 22 },
  { name: 'Pan 4', x: 17.0, y: -16.0, r: 0.8, n: 22 },
  { name: 'Pan 5, Little West rim', x: 43.0, y: -6.0, r: 1.2, n: 24 },
  { name: 'the bootprint photographs, north of the LM', x: -2.5, y: 7.6, r: 1.0, n: 18 },
];

let printsMemo: Print[] | null = null;
/** Every boot print, from the walks and the trampled ground (seeded: always the same). */
export function bootPrints(): Print[] {
  if (printsMemo) return printsMemo;
  const out: Print[] = [];
  const rnd = rng(0xa11);
  for (const w of WALKS) {
    for (let pass = 0; pass < w.passes; pass++) {
      const back = pass % 2 === 1;
      const pts = back ? [...w.path].reverse() : w.path;
      // Each pass a little to one side of the last.
      const shift = (pass - (w.passes - 1) / 2) * 0.45 + (rnd() - 0.5) * 0.2;
      let carry: number = rnd() * w.stride, foot = 0;
      for (let k = 0; k + 1 < pts.length; k++) {
        const [x0, y0] = pts[k], [x1, y1] = pts[k + 1];
        const L = Math.hypot(x1 - x0, y1 - y0);
        const ux = (x1 - x0) / L, uy = (y1 - y0) / L;
        const heading = Math.atan2(ux, uy) / D;
        let s = carry;
        for (; s < L; s += w.stride) {
          // Left and right feet either side of the line (side > 0: to the right of the way walked).
          const side = (foot++ % 2 ? 1 : -1) * 0.12 + shift;
          out.push({
            x: x0 + ux * s + uy * side + (rnd() - 0.5) * 0.06,
            y: y0 + uy * s - ux * side + (rnd() - 0.5) * 0.06,
            heading: heading + (rnd() - 0.5) * 14,
          });
        }
        carry = s - L;
      }
    }
  }
  for (const a of TRAMPLED) {
    for (let k = 0; k < a.n; k++) {
      const r = a.r * Math.sqrt(rnd()), t = rnd() * 2 * Math.PI;
      out.push({ x: a.x + r * Math.cos(t), y: a.y + r * Math.sin(t), heading: rnd() * 360 });
    }
  }
  // None under the descent stage's footpads, inside its body's shadow on the ground, or in the experiments' own feet.
  const pads = footpads();
  return (printsMemo = out.filter((p) =>
    Math.hypot(p.x, p.y) > 1.9 && pads.every((q) => Math.hypot(p.x - q.x, p.y - q.y) > 0.65) &&
    Math.hypot(p.x - 0.3, p.y + 28.5) > 0.45 && Math.hypot(p.x + 6.4, p.y + 24) > 0.4));
}

/** How trodden the ground is at (x, y): about the number of prints within half a metre. */
export function trodden(x: number, y: number, prints: readonly Print[] = bootPrints()): number {
  let s = 0;
  for (const p of prints) {
    const dx = p.x - x, dy = p.y - y, d2 = dx * dx + dy * dy;
    if (d2 < 1.2) s += Math.exp(-d2 / (2 * 0.3 * 0.3));
  }
  return s;
}

/**
 * The descent engine's mark on the ground at (x, y): `albedo` a factor on
 * the ground's brightness (the blast zone round a landing site is brighter:
 * the fine dust scoured off, LROC), `smooth` 0..1 how much of the small
 * relief was blown flat.
 */
export function blast(x: number, y: number): { albedo: number; smooth: number } {
  const r = Math.hypot(x, y);
  // Radial streaks: the exhaust spread along the ground in rays.
  const a = Math.atan2(y, x);
  const streak = 0.5 * Math.sin(a * 23 + 1.3) + 0.3 * Math.sin(a * 57 + 0.4) + 0.2 * Math.sin(a * 131 + 2.2);
  const halo = smoothstep(2, 10, r) * (1 - smoothstep(30, 90, r));
  const albedo = 1 + 0.09 * halo * (1 + 0.35 * streak) - 0.04 * (1 - smoothstep(1.5, 5, r));
  return { albedo, smooth: 0.8 * (1 - smoothstep(6, 35, r)) };
}
