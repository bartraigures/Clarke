// The Apollo 14 site, Fra Mauro, as it is now: the descent stage of the
// lunar module Antares (landed 5 February 1971); the ALSEP some 180 m west of
// it with the laser retroreflector beyond, the active seismic experiment's
// geophone line running south; the MET, the two-wheeled handcart, parked at
// the MESA after the climb towards Cone crater; the flag, the TV camera, the
// erectable S-band antenna; Shepard's two golf balls and Mitchell's
// "javelin"; the boot prints and the cart's tracks.
//
// POSITIONS AND THEIR SOURCES (offsets: m east, north of the LM's centre)
//   LM            3.64589 S, 17.47194 W (342.52806 E), -1062 m: LROC
//                 "Coordinates of lunar anthropogenic targets" (28 July 2016),
//                 Wagner et al., Icarus 283 (2017) 92-103; +-0.4 m.
//   ALSEP         Central station 3.64419 S, 17.47768 W; PSE 3.64408 S,
//                 17.47767 W (same table): (-173.6, +51.5), (-173.3, +54.9).
//                 ALSJ "ALSEP deployment" (a14.alsepdep): PSE "10 feet north"
//                 of the central station; subpallet "10 feet northeast";
//                 mortar package "10 feet northwest", "lined up almost due
//                 north"; SIDE "55 feet / 17 m southeast", the CCIG "about 4
//                 feet to the southeast" of it "pointing almost due south";
//                 the geophone line 94.5 m "on an azimuth about 10 degrees
//                 east of south", geophones at 10, 160 and 310 feet; the
//                 CPLEE "lined up due east" (its place estimated); the RTG's
//                 place estimated.
//   LRRR          3.64422 S, 17.47880 W: lunar laser ranging solution (Davies
//                 et al. 1987, as listed by the ALSJ landing-site coordinates
//                 page): (-207.5, +50.6), 34 m west of the central station
//                 (Shepard: "100 feet west of the Central Station").
//   MET           "Ed positions the MET at the MESA" (ALSJ, end of EVA-2):
//                 by the MESA, place estimated.
//   Golf balls    Hit "from east to west" near the TV camera (ALSJ); Andy
//                 Saunders' 2021 restoration of the TV and film put them about
//                 24 and 40 yards out; the javelin "just a hair further than
//                 the golf ball". Places estimated from those.
//   Flag, TV, S-band antenna, PLSS backpacks, bags: estimated.
//   Craters       Cone, Triplet, Weird and Flank by eye from the annotated LROC
//                 NAC image M104634241LE (LROC image 105, "Trail of Discovery
//                 at Fra Mauro", 1.08 m a pixel), to some 10 m; the small ones
//                 near the LM and the ALSEP from the NAC close-up
//                 M150633128LR (LROC image 285, 0.5 m a pixel), to a few m.
//                 Depths estimated (Cone: about 340 m across and 75 m deep in
//                 the literature; drawn 65 m from rim crest to floor).
//   Tracks        The walked path and the MET's tracks to the ALSEP traced
//                 from M150633128LR; the start of EVA-2's tracks towards Cone
//                 from M104634241LE.
//   The ground    The game's height map leaves a 26 deg slope across the
//                 ALSEP (Fra Mauro's ridges smoothed into one long slope): the
//                 ground within 280 m is laid to LROC's elevations (LM -1062
//                 m, ALSEP and PSE -1064 m), easing back over 400 m.
//   Heading       The LM's yaw on the ground is not in the sources used here:
//                 taken as due west, as the approach ran (estimated).
import { LM, LM_CONTACTS, box4, tri3 } from './geom';
import type { SiteData, SiteObjectData } from './types';

const LROC = 'LROC 2016 coordinates (Wagner et al. 2017)';
const ALSJ = 'ALSJ a14.alsepdep';
const CS = { x: -173.6, y: 51.5 };
const at = (bearing: number, range: number, from = CS) => ({
  x: +(from.x + range * Math.sin((bearing * Math.PI) / 180)).toFixed(2),
  y: +(from.y + range * Math.cos((bearing * Math.PI) / 180)).toFixed(2),
});
const SIDE = at(135, 16.8);
const G = [at(170, 3.05), at(170, 48.8), at(170, 94.5)];
const LRRR = { x: -207.5, y: 50.6 };
const MET = { x: -5.6, y: 4.8 };
const TV = { x: -12.0, y: 15.5 };
const FLAG = { x: -9.5, y: -6.0 };
const SBAND = { x: 6.0, y: -13.0 };

/** The walked path (and the MET's) from the LM to the ALSEP, traced from the LROC close-up. */
const TO_ALSEP: [number, number][] = [[-4, 2], [-19, 21], [-39, 27], [-69, 32.5], [-94, 36], [-119, 42], [-144, 49], [-166.5, 52.5]];
/** EVA-2's tracks east towards Cone crater (MET and boots), traced from M104634241LE. */
const TO_CONE: [number, number][] = [[4, 1], [100, 50], [201, 105], [374, 148], [542, 154], [736, 181], [877, 218], [1071, 370], [1260, 467]];

const objects: SiteObjectData[] = [
  {
    id: 'antares', name: "Antares's descent stage", kind: 'descent-stage', x: 0, y: 0, heading: 270,
    contacts: LM_CONTACTS, sink: LM.padSink, obstacle: 12, maxTilt: 6,
    source: `${LROC}: 3.64589 S, 342.52806 E, -1062 m, +-0.4 m; heading estimated (due west)`,
  },
  {
    id: 'alsep14', name: 'ALSEP central station (Apollo 14)', kind: 'alsep-central', ...CS, heading: 180,
    contacts: box4(0.35, 0.3), source: `${LROC}: ALSEP 3.64419 S, 342.52232 E`,
  },
  {
    id: 'pse14', name: 'Passive Seismic Experiment (Apollo 14), under its thermal skirt', kind: 'pse', x: -173.3, y: 54.9, heading: 90,
    contacts: box4(0.2, 0.2), source: `${LROC}: PSE 3.64408 S, 342.52233 E ("10 feet north" of the central station, ${ALSJ})`,
  },
  {
    id: 'lrrr14', name: 'Laser Ranging Retroreflector (Apollo 14)', kind: 'lrrr', ...LRRR, heading: 270,
    contacts: box4(0.33, 0.33), source: 'Laser-ranging solution (Davies et al. 1987, ALSJ coordinates page): 3.64422 S, 17.47880 W; "100 feet west of the Central Station"',
  },
  {
    id: 'subpallet14', name: 'ALSEP subpallet', kind: 'subpallet', ...at(45, 3.05), heading: 45,
    contacts: box4(0.35, 0.3), source: `${ALSJ}: "(10 feet) northeast of the central station"`,
  },
  {
    id: 'mortar14', name: 'Mortar package of the Active Seismic Experiment (its grenades never fired from the Moon)', kind: 'mortar', ...at(315, 3.05), heading: 0,
    contacts: box4(0.25, 0.2), source: `${ALSJ}: "10 feet northwest", "lined up almost due north"`,
  },
  {
    id: 'side14', name: 'Suprathermal Ion Detector (SIDE)', kind: 'side', ...SIDE, heading: 180,
    contacts: tri3(0.25), source: `${ALSJ}: "55 feet/17 m southeast from the Central Station"`,
  },
  {
    id: 'ccig14', name: 'Cold Cathode Ion Gauge', kind: 'ccig', x: SIDE.x + 0.86, y: SIDE.y - 0.86, heading: 185,
    contacts: box4(0.1, 0.08), small: true, source: `${ALSJ}: "about 4 feet to the southeast" of the SIDE, "pointing almost due south"`,
  },
  {
    id: 'cplee14', name: 'Charged Particle Lunar Environment Experiment', kind: 'cplee', x: CS.x - 2.5, y: CS.y - 4.5, heading: 90,
    contacts: box4(0.15, 0.12), small: true, source: `${ALSJ}: "lined up due east"; place estimated`, estimated: true,
  },
  {
    id: 'rtg14', name: 'SNAP-27 radioisotope generator', kind: 'rtg', x: CS.x - 3.0, y: CS.y - 1.2, heading: 90,
    contacts: box4(0.2, 0.2), source: 'A few metres from the central station on its power cable; place estimated', estimated: true,
  },
  ...G.map((g, i): SiteObjectData => ({
    id: `geophone14-${i + 1}`, name: `Geophone ${i + 1} and its marker flag (${[10, 160, 310][i]} feet down the line)`, kind: 'geophone-flag', ...g, heading: 170,
    contacts: [[0, 0]], small: true, source: `${ALSJ}: geophones at 10, 160 and 310 feet on an azimuth about 10 deg east of south`,
  })),
  {
    id: 'met', name: 'The MET, the two-wheeled handcart, parked at the MESA', kind: 'met', ...MET, heading: 200,
    contacts: [[0.0, 0.36], [0.0, -0.36], [-1.2, 0]], source: 'ALSJ end of EVA-2: "Ed positions the MET at the MESA"; place estimated', estimated: true,
  },
  {
    id: 'flag14', name: 'The flag, bleached white', kind: 'flag-standing', ...FLAG, heading: 120,
    contacts: [[0, 0]], source: 'Planted on EVA-1 near the LM; place estimated (LROC has not settled whether it stands)', estimated: true,
  },
  {
    id: 'tv14', name: 'Colour television camera on its tripod', kind: 'tv', ...TV, heading: 135,
    contacts: [[0.45, 0], [-0.225, 0.39], [-0.225, -0.39]], source: 'Near the LM, aimed at it ("Aim it back at the LM", ALSJ); place estimated', estimated: true,
  },
  {
    id: 'sband14', name: 'Erectable S-band antenna', kind: 'sband', ...SBAND, heading: 75,
    contacts: tri3(0.9), source: 'Deployed on EVA-1 (ALSJ mentions its legs\' shadows); place and pointing estimated', estimated: true,
  },
  {
    id: 'golf-ball-1', name: "Shepard's first golf ball", kind: 'golf-ball', x: -29, y: 9, heading: 0,
    contacts: [[0, 0]], small: true, source: 'About 24 yards out (A. Saunders, 2021), hit east to west (ALSJ); place estimated', estimated: true,
  },
  {
    id: 'golf-ball-2', name: "Shepard's second golf ball", kind: 'golf-ball', x: -44, y: 12, heading: 0,
    contacts: [[0, 0]], small: true, source: 'About 40 yards out (A. Saunders, 2021), hit east to west (ALSJ); place estimated', estimated: true,
  },
  {
    id: 'javelin', name: "Mitchell's javelin (a solar wind staff)", kind: 'swc-staff', x: -45.5, y: 13.5, heading: 270, lying: true,
    contacts: [[0, 0], [0.7, 0], [1.4, 0]], small: true, source: '"Just a hair further than the golf ball" (ALSJ); place estimated', estimated: true,
  },
  ...([[-7.2, -2.6, 200], [-8.4, 0.8, 115]] as const).map(([x, y, h], i): SiteObjectData => ({
    id: `plss14-${i + 1}`, name: `Portable life support system (${i ? 'Mitchell' : 'Shepard'})`, kind: 'plss', x, y, heading: h, lying: true,
    contacts: box4(0.33, 0.23), small: true, source: 'Thrown out of the hatch before lift-off; place estimated', estimated: true,
  })),
  ...([[-6.3, 1.7, 40], [-9.2, -2.2, 290]] as const).map(([x, y, h], i): SiteObjectData => ({
    id: `bag14-${i + 1}`, name: 'Jettison bag', kind: 'bag', x, y, heading: h, lying: true,
    contacts: box4(0.25, 0.15), small: true, source: 'Thrown out before lift-off; place estimated', estimated: true,
  })),
];

const WIDE = 'By eye from LROC NAC M104634241LE (annotated, LROC image 105), ~10 m; depth estimated';
const CLOSE = 'By eye from LROC NAC M150633128LR (LROC image 285), a few m; depth estimated';

export const APOLLO14: SiteData = {
  id: 'apollo14',
  name: 'Apollo 14 site',
  mission: 'Apollo 14',
  centreName: "Antares's descent stage",
  body: 'moon',
  anchor: { lat: -3.64589, lon: -17.47194, elevation: -1062, source: `${LROC}: 3.64589 S, 342.52806 E, -1062 m, +-0.4 m` },
  forwardBearing: 270,
  forwardSource: 'Not in the sources used: taken as due west, along the approach (estimated)',
  keepOut: 2000,
  discs: [
    { name: 'Antares', x: -15, y: 5, radius: 70 },
    { name: 'the Apollo 14 ALSEP', x: -180, y: 32, radius: 62 },
  ],
  objects,
  craters: [
    { name: 'Cone crater', x: 1163, y: 648, radius: 170, depth: 55, rim: 10, source: WIDE },
    { name: 'Triplet (north)', x: 93, y: -52, radius: 30, depth: 7, rim: 1.2, source: WIDE },
    { name: 'Triplet (middle)', x: 139, y: -128, radius: 38, depth: 9, rim: 1.5, source: WIDE },
    { name: 'Triplet (south)', x: 149, y: -263, radius: 42, depth: 10, rim: 1.5, source: WIDE },
    { name: 'Weird crater', x: 352, y: 40, radius: 17, depth: 3.5, rim: 0.6, source: WIDE },
    { name: 'Flank crater', x: 969, y: 283, radius: 15, depth: 3, rim: 0.5, source: WIDE },
    { name: 'small crater by the path to the ALSEP', x: -76.5, y: 45, radius: 4.5, depth: 0.9, rim: 0.15, source: CLOSE },
    { name: 'small crater south-west of the LM', x: -31, y: -30.5, radius: 5, depth: 1.0, rim: 0.2, source: CLOSE },
    { name: 'small crater (-103, -37)', x: -103, y: -37, radius: 6, depth: 1.2, rim: 0.2, source: CLOSE },
    { name: 'small crater (-70, -69)', x: -70, y: -69, radius: 6.5, depth: 1.3, rim: 0.2, source: CLOSE },
    { name: 'small crater (-128, -44)', x: -128, y: -44, radius: 6, depth: 1.2, rim: 0.2, source: CLOSE },
    { name: 'small crater (-139, 7)', x: -139, y: 7, radius: 4, depth: 0.8, rim: 0.15, source: CLOSE },
  ],
  level: {
    radius: 280, fade: 400,
    points: [
      { x: -173.6, y: 51.5, elevation: -1064, source: `${LROC}: ALSEP -1064 m` },
      { x: -173.3, y: 54.9, elevation: -1064, source: `${LROC}: PSE -1064 m` },
    ],
  },
  walks: [
    { name: 'LM to the ALSEP pulling the MET (EVA-1, and back)', path: TO_ALSEP, stride: 0.8, passes: 4 },
    { name: 'central station to the LRRR', path: [[-175, 51], [-190, 51], [-205.5, 50.8]], stride: 0.7, passes: 2 },
    { name: 'central station to the SIDE', path: [[-172, 50], [-167, 45], [-162.5, 40.5]], stride: 0.7, passes: 2 },
    { name: 'the geophone line, thumping (Mitchell)', path: [[G[0].x, G[0].y - 0.5], [G[1].x, G[1].y], [G[2].x, G[2].y + 0.5]], stride: 0.7, passes: 2 },
    { name: 'EVA-2 east towards Cone crater (with the MET)', path: TO_CONE, stride: 0.9, passes: 2 },
    { name: 'ladder to the TV camera', path: [[-5, 0.5], [-8, 7], [TV.x + 0.4, TV.y - 0.6]], stride: 0.75, passes: 3 },
    { name: 'ladder to the flag', path: [[-5, -0.8], [-7.5, -3.5], [FLAG.x + 0.4, FLAG.y + 0.4]], stride: 0.7, passes: 2 },
    { name: 'SEQ bay to the S-band antenna', path: [[3.2, -3.2], [4.8, -8], [SBAND.x - 0.6, SBAND.y + 1.2]], stride: 0.7, passes: 3 },
    { name: 'round the descent stage (inspection)', path: [[-5.2, -1.5], [-3.5, -4.5], [0, -5.6], [3.6, -4.2], [5.4, 0], [3.8, 4.2], [0, 5.6], [-3.6, 4.0], [-5.2, 1.0]], stride: 0.7, passes: 2 },
  ],
  trampled: [
    { name: 'foot of the ladder', x: -5.4, y: 0, r: 2.4, n: 160 },
    { name: 'at the MESA (and the MET)', x: -3.6, y: 3.6, r: 2.2, n: 130 },
    { name: 'at the SEQ bay', x: 3.4, y: -3.4, r: 2.0, n: 90 },
    { name: 'the golf tee', x: -7, y: 7.5, r: 1.0, n: 25 },
    { name: 'at the flag', x: FLAG.x, y: FLAG.y, r: 1.5, n: 40 },
    { name: 'at the TV camera', x: TV.x, y: TV.y, r: 1.4, n: 30 },
    { name: 'at the S-band antenna', x: SBAND.x, y: SBAND.y, r: 2.0, n: 60 },
    { name: 'at the central station', x: CS.x, y: CS.y - 1.2, r: 2.6, n: 150 },
    { name: 'at the PSE', x: -173.3, y: 54.9, r: 2.0, n: 60 },
    { name: 'where the MET stood at the ALSEP', x: CS.x - 1, y: CS.y - 8, r: 1.6, n: 50 },
    { name: 'at the LRRR', x: LRRR.x, y: LRRR.y, r: 2.0, n: 60 },
    { name: 'at the SIDE', x: SIDE.x, y: SIDE.y, r: 1.6, n: 45 },
  ],
  trails: [
    { name: "the MET's tracks and the walked path to the ALSEP", path: TO_ALSEP, width: 2.2, albedo: 0.92, source: 'LROC NAC M150633128LR' },
    { name: "EVA-2's tracks towards Cone crater", path: TO_CONE, width: 2.0, albedo: 0.94, source: 'LROC NAC M104634241LE' },
  ],
  cables: [
    { name: 'geophone line, near part', from: { object: 'alsep14', own: [-0.3, 0, 0.1] }, to: { object: 'geophone14-2', back: 0 }, meander: 0.35, loop: false },
    { name: 'geophone line, far part', from: { object: 'geophone14-2', own: [0, 0, 0.02] }, to: { object: 'geophone14-3', back: 0 }, meander: 0.35, loop: false },
  ],
  printClear: [
    { x: CS.x, y: CS.y, r: 0.6 },
    { x: -173.3, y: 54.9, r: 0.9 },
    { x: LRRR.x, y: LRRR.y, r: 0.45 },
    { x: SBAND.x, y: SBAND.y, r: 0.5 },
  ],
  printSeed: 0xa14,
  views: {
    alsep14: { eye: [-160, 38, 2.4], look: [-178, 53, 0.3], what: 'the Apollo 14 ALSEP from the south-east, the LRRR beyond' },
    'met-tracks': { eye: [-30, 18, 1.8], look: [-70, 33, 0], what: "the MET's tracks and the boot prints towards the ALSEP" },
    golf: { eye: [-6, 6, 1.6], look: [-40, 11, 0], what: "where Shepard played golf: the balls lie to the west" },
    'cone-rim': { eye: [1000, 560, 2], look: [1163, 648, -30], what: 'Cone crater from near the end of EVA-2 (outside the drawn ground: the patch shows it)' },
    overview14: { eye: [-40, -30, 20], look: [-90, 30, 0], what: 'Antares and the path to the ALSEP from 20 m up' },
  },
  sources: [
    'LROC "Coordinates of lunar anthropogenic targets" (28 July 2016); Wagner et al., Icarus 283 (2017) 92-103',
    'LROC NAC M150633128LR close-up (LROC image 285, "New View of Apollo 14"); M104634241LE annotated (LROC image 105)',
    'Apollo Lunar Surface Journal: Apollo 14 ALSEP deployment; "A Nice Day for a Game of Golf"; landing-site coordinates page',
  ],
};
