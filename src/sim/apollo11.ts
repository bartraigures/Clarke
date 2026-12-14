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
//
// THE FRAMEWORK
//   This is one heritage site among several (sim/heritage/: types.ts the
//   SiteData interface, site.ts the maths, index.ts the list). The data is
//   exported as APOLLO11 (a SiteData); the names below (EAGLE, siteLatLon,
//   heritageCaution, ...) are kept for this site alone, as before. The game
//   itself uses sim/heritage/index.ts, which works over every site.
import { rangeBearing, type Ground } from './surface';
import { D, LM, LM_CONTACTS, MESA_FOOT, MOON_R, box4, craterHeight, out, rotate } from './heritage/geom';
import { HeritageSite, SOLE, blast, localIn, seat, slopeAt, trodden as troddenOn, type LocalFrame, type Pose, type Print } from './heritage/site';
import type { CraterData, SiteData, SiteObjectData, TrampleData, WalkData } from './heritage/types';

export { LM, MOON_R, craterHeight, out, rotate, SOLE, blast, localIn, seat, slopeAt, box4 };
export type { LocalFrame, Pose, Print };

/** The descent stage of Eagle (LROC / Wagner et al. 2017). */
export const EAGLE = { lat: 0.67416, lon: 23.47314 } as const;
/** The site's ground radius (LROC elevation -1926 m), for turning offsets into latitude and longitude. */
export const R_SITE = MOON_R - 1926;
/** Bearing of the LM's +Z axis (forward hatch, ladder, the leg without a probe), deg. */
export const FORWARD_BEARING = 256.7;
/** The protected zone round the descent stage, m. */
export const KEEP_OUT = 2000;
/** Name for messages. */
export const SITE_NAME = 'Tranquility Base';

/** The disc of ground drawn finely (render/heritage.ts) and kept clear of generated rocks: centre (x, y) and radius, m. */
export const DISC_CENTRE = { x: 20, y: -4 } as const;
export const SITE_DISC = 100;

// ---------- the ground: craters ----------

export type Crater = CraterData;
const CRATER_SOURCE = 'ALSJ / traverse map (see sim/apollo11.ts)';
export const LITTLE_WEST: Crater = { name: 'Little West', x: 60, y: -3, radius: 16.5, depth: 4.0, rim: 0.7, source: CRATER_SOURCE };
export const CRATERS: readonly Crater[] = [
  LITTLE_WEST,
  { name: 'Double Crater (east bowl)', x: -17.6, y: -1.0, radius: 3.5, depth: 0.7, rim: 0.15, source: CRATER_SOURCE },
  { name: 'Double Crater (north bowl)', x: -18.6, y: 4.0, radius: 3.0, depth: 0.55, rim: 0.12, source: CRATER_SOURCE },
];

// ---------- the objects ----------

export type ObjectKind =
  | 'descent-stage' | 'flag' | 'psep' | 'lrrr' | 'tv' | 'plss' | 'overshoe' | 'bag' | 'armrest' | 'packet' | 'alscc' | 'swc-staff' | 'scrap';

export interface SiteObject extends SiteObjectData {
  kind: ObjectKind;
}

/** The site's hardware and everything left there. */
const flagBase = out(308.7, 10.7);
export const OBJECTS: readonly SiteObject[] = [
  {
    id: 'descent-stage', name: "Eagle's descent stage", kind: 'descent-stage', x: 0, y: 0, heading: FORWARD_BEARING,
    // Its pads, in its own frame (x along +Z, y to its left = -Y).
    contacts: LM_CONTACTS, sink: LM.padSink, obstacle: 12,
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


// ---------- boot prints ----------

/** Places along which they walked (polylines, m), with their stride (m between successive prints) and passes. */
export const WALKS: readonly WalkData[] = [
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
export const TRAMPLED: readonly TrampleData[] = [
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


/** The views space.apollo.view knows here (besides one per object): eye (m east, north; height over the ground), and what to look at. */
const VIEWS = (() => {
  const v: NonNullable<SiteData['views']> = {};
  const lad = out(FORWARD_BEARING, LM.padRadius);
  v.eagle = { eye: [-11, -9, 1.7], look: [0, 0, 1.8], what: "Eagle's descent stage from the south-west" };
  v.descent = v.eagle;
  v['eagle-east'] = { eye: [12, 6, 1.7], look: [0, 0, 1.8], what: 'the descent stage from the east (the engine bell, the SEQ bay)' };
  v.ladder = { eye: [lad.x * 1.9, lad.y * 1.9 - 0.6, 1.6], look: [lad.x * 0.72, lad.y * 0.72, 1.5], what: 'the ladder, the blank plate on its strut, the porch' };
  v.plaque = { eye: [lad.x * 1.45, lad.y * 1.45, 1.55], look: [lad.x * 0.73, lad.y * 0.73, 1.55], what: 'the blank plate on the ladder strut' };
  v.mesa = { eye: [-7, 6, 1.6], look: [-2, 1.2, 1.2], what: 'the lowered MESA, the TV cable leaving it' };
  v.experiments = { eye: [-12, -34, 2.2], look: [-3, -26, 0.3], what: 'the seismometer and the retroreflector' };
  v['little-west'] = { eye: [LITTLE_WEST.x - LITTLE_WEST.radius - 3, LITTLE_WEST.y - 4, 1.7], look: [LITTLE_WEST.x + 4, LITTLE_WEST.y, -2.5], what: 'Little West crater from its west rim, where Armstrong stood' };
  v.run = { eye: [-9, -25, 1.6], look: [30, -10, 0], what: "Armstrong's run east from the LRRR towards Little West" };
  v.prints = { eye: [-7.4, -3.4, 1.1], look: [-5.4, -1.0, 0], what: 'boot prints at the foot of the ladder' };
  v.bootprints = v.prints;
  v['prints-run'] = { eye: [8, -19, 1.1], look: [12, -15.5, 0], what: "the prints of Armstrong's run" };
  v.jettison = { eye: [-11.5, -5, 1.5], look: [-7.5, -1.5, 0.1], what: 'the PLSS backpacks, overshoes, bags and armrests in front of the ladder' };
  v.blast = { eye: [-25, 18, 6], look: [0, 0, 0.5], what: 'the blast zone round the descent stage, from above' };
  v.overview = { eye: [-45, -55, 14], look: [15, -5, 0], what: 'the whole site from the south-west, 14 m up' };
  return v;
})();

/** Tranquility Base as a heritage site (sim/heritage/types.ts). */
export const APOLLO11: SiteData = {
  id: 'apollo11',
  name: SITE_NAME,
  mission: 'Apollo 11',
  centreName: "Eagle's descent stage",
  body: 'moon',
  anchor: { ...EAGLE, elevation: -1926, source: 'LROC 2016 coordinates (Wagner et al. 2017): 0.67416 N, 23.47314 E, -1926 m, +-0.3 m' },
  forwardBearing: FORWARD_BEARING,
  forwardSource: 'ALSJ Apollo 11 photogrammetry: LM rotated 13.3 deg counterclockwise from due west',
  keepOut: KEEP_OUT,
  discs: [{ name: 'Tranquility Base', x: DISC_CENTRE.x, y: DISC_CENTRE.y, radius: SITE_DISC }],
  objects: OBJECTS as SiteObjectData[],
  craters: CRATERS as CraterData[],
  walks: WALKS as WalkData[],
  trampled: TRAMPLED as TrampleData[],
  cables: [{ name: 'TV cable', from: { object: 'descent-stage', own: MESA_FOOT }, to: { object: 'tv', back: 0.15 } }],
  printClear: [{ x: 0.3, y: -28.5, r: 0.45 }, { x: -6.4, y: -24, r: 0.4 }],
  printSeed: 0xa11,
  views: VIEWS,
  sources: [
    'LROC "Spacecraft related coordinates, 2016 update"; Wagner et al., Icarus 283 (2017) 92-103',
    'Apollo Lunar Surface Journal: Apollo 11 photogrammetry, landing-site coordinates (laser ranging), traverse map',
  ],
};

/** The worked-out site (sim/heritage/site.ts). */
export const TRANQUILITY = new HeritageSite(APOLLO11);

// ---------- this site's names, as before ----------

export const siteLatLon = (x: number, y: number) => TRANQUILITY.latLon(x, y);
export const siteXY = (lat: number, lon: number) => TRANQUILITY.xy(lat, lon);
export const siteFrameOn = (ground: Ground) => TRANQUILITY.frameOn(ground);
export const siteRelief = (lat: number, lon: number) => TRANQUILITY.relief(lat, lon);
/** A ground with the site's craters pressed in (the Moon's; any other body's is returned as it is). */
export function withSite(bodyId: string, ground: Ground): Ground {
  if (bodyId !== 'moon') return ground;
  return (lat, lon) => ground(lat, lon) + siteRelief(lat, lon);
}
/** Inside the finely drawn disc (generated rocks are kept out of it: they would sit on the lattice, not on the craters). */
export const inSiteDisc = (bodyId: string, lat: number, lon: number, margin = 0) => bodyId === 'moon' && TRANQUILITY.discAt(lat, lon, margin) >= 0;
/** Range and bearing from the descent stage, m and deg. */
export const fromEagle = (lat: number, lon: number) => rangeBearing(EAGLE.lat, EAGLE.lon, lat, lon, R_SITE);
/** The warning for a landing aimed within KEEP_OUT of the descent stage (the autopilot still flies it), or null. */
export const heritageCaution = (bodyId: string, lat: number, lon: number) => (bodyId === 'moon' ? TRANQUILITY.caution(lat, lon) : null);
/** Near the site (within the keep-out): range and bearing to the descent stage, for the landing display. */
export const heritageNear = (bodyId: string, lat: number, lon: number) => (bodyId === 'moon' ? TRANQUILITY.near(lat, lon) : null);
/** Touching down on the hardware itself: the descent stage (her feet span about 16 m). */
export const heritageObstacle = (bodyId: string, lat: number, lon: number) => (bodyId === 'moon' ? TRANQUILITY.obstacle(lat, lon) : null);
export const legBearings = () => TRANQUILITY.legBearings();
export const footpads = () => TRANQUILITY.footpads();
export const objectById = (id: string) => OBJECTS.find((o) => o.id === id);
/** Every boot print, from the walks and the trampled ground (seeded: always the same). */
export const bootPrints = () => TRANQUILITY.bootPrints();
/** How trodden the ground is at (x, y): about the number of prints within half a metre. */
export const trodden = (x: number, y: number, prints: readonly Print[] = bootPrints()) => troddenOn(x, y, prints);
void D;
