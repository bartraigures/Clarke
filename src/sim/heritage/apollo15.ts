// The Apollo 15 site, Hadley-Apennine, as it is now: the descent stage of the
// lunar module Falcon (landed 30 July 1971), leaning 11 deg with its rear and
// south pads in a small crater; the Lunar Roving Vehicle parked 130 m east
// for the lift-off television, the Fallen Astronaut and the memorial plaque
// behind it; the ALSEP some 105 m west-north-west with the 300-cube laser
// retroreflector beyond; the flag; the hammer of the falling-feather
// demonstration; Hadley Rille 2 km west; the rover's ruts and the boot prints.
//
// SOURCES (offsets: m east, north of the LM's centre)
//   LROC16   LROC "Coordinates of lunar anthropogenic targets" (28 July 2016),
//            Wagner et al., Icarus 283 (2017) 92-103: LM 26.13239 N 3.63330 E
//            -1931 m (+-1.0 m), ALSEP 26.13406 3.62991 -1924 m, PSE 26.13411
//            3.62980 -1924 m, LRV 26.13174 3.63803 -1928 m.
//   MR       Apollo 15 Mission Report section 4 (apollojournals.org/alsj/a15/
//            a15mr-4.htm): each ALSEP instrument's distance and direction
//            from the central station; section 7: the landing attitude.
//   ALSJ     Apollo Lunar Surface Journal, apollojournals.org/alsj/a15/.
//   ILRS     Laser ranging retroreflector 26.1334 N 3.6285 E (frame not
//            stated; 45 m at 245 deg from the LROC central station against the
//            MR's "43 meters ... west-southwest").
//   PDS      a15a_hfe (pds-geosciences.wustl.edu): heat flow layout.
//   IAU      IAU Gazetteer crater centres (1 arcminute, +-250 m) and sizes.
// THE GROUND
//   The game's height map is close here (-1925 m against -1931 m) but the
//   site is levelled to LROC's elevations within 250 m all the same. Hadley
//   Rille (1.2 km wide, about 350 m deep, 25 deg walls) is nowhere in the
//   height map (about 4 km a sample): it is pressed in as a channel along a
//   sketched centre line through Stations 9A and 10 (its east rim) and Elbow
//   crater, eased out at both ends.
// ESTIMATED
//   The LM's yaw (west), the LRV's heading, the flag, the RTG (planned
//   place), the hammer, the figure and plaque, every crater depth, the
//   rille's line, the traverses between the navigation fixes.
import { LM, LM_CONTACTS, LRV_CONTACTS, LRV_RUTS, MOON_R, box4, navPoints, offsetOf, out, tri3 } from './geom';
import type { SiteData, SiteObjectData } from './types';

const ANCHOR = { lat: 26.13239, lon: 3.6333, elevation: -1931 };
const R = MOON_R + ANCHOR.elevation;
const LROC = 'LROC 2016 coordinates (Wagner et al. 2017)';
const MR = 'Apollo 15 Mission Report (a15mr-4)';
const ll = (lat: number, lon: number) => {
  const p = offsetOf(ANCHOR.lat, ANCHOR.lon, lat, lon, R);
  return { x: +p.x.toFixed(2), y: +p.y.toFixed(2) };
};
const pt = (b: number, r: number, from = { x: 0, y: 0 }) => {
  const p = out(b, r, from.x, from.y);
  return { x: +p.x.toFixed(2), y: +p.y.toFixed(2) };
};
const xy = (p: { x: number; y: number }): [number, number] => [Math.round(p.x), Math.round(p.y)];

const CS = ll(26.13406, 3.62991);
const PSE = ll(26.13411, 3.6298);
const LRV = ll(26.13174, 3.63803);
const LRV_HEADING = 285;
const HFE = pt(22.5, 9, CS);
const SIDE = pt(67.5, 17, CS);
const LRRR = ll(26.1334, 3.6285);
const MESA = pt(315, 2.9);
const FLAG = { x: 9, y: 9 };
const behindLRV = (d: number, side: number) => pt(LRV_HEADING + 90, side, pt(LRV_HEADING + 180, d, LRV));

const objects: SiteObjectData[] = [
  {
    id: 'falcon', name: "Falcon's descent stage, leaning back and to the south", kind: 'descent-stage', x: 0, y: 0, heading: 270,
    contacts: LM_CONTACTS, sink: LM.padSink, obstacle: 12, maxTilt: 12, tilt: { deg: 11.0, toward: 141 },
    source: `${LROC}: 26.13239 N, 3.63330 E, -1931 m, +-1.0 m; +Z west (ALSJ a15.landing: "the plus-Z (west) and the plus-Y (north) footpads touched about simultaneously"), ` +
      'exact yaw not recorded; lean from the MR: "titled back 6.9 degrees and to the left (south) 8.6 degrees" (11.0 deg towards 141)',
  },
  {
    id: 'rover15', name: 'Lunar Roving Vehicle, parked for the lift-off television (a Bible on the hand controller, a brush on the seat)', kind: 'lrv',
    ...LRV, heading: LRV_HEADING, contacts: LRV_CONTACTS,
    source: `${LROC}: LRV 26.13174 N, 3.63803 E (131 m at 099; plan: "100 meters east of the LM on a heading of 96"); heading estimated from ALSJ a15.clsout3: ` +
      '"Dave parked the Rover facing slightly to the right of the LM"',
    estimated: true,
  },
  {
    id: 'fallen-astronaut', name: 'Fallen Astronaut, the 8.5 cm aluminium figure', kind: 'figurine', ...behindLRV(1.9, 0.3), heading: 0,
    contacts: [[0, 0]], lying: true, small: true,
    source: 'Scott (1971 debrief): "we put it right by the Rover"; ALSJ a15.clsout3 (AS15-88-11894): "beyond the back of the Rover"; place estimated', estimated: true,
  },
  {
    id: 'plaque15', name: 'Memorial plaque with fourteen names', kind: 'packet', ...behindLRV(2.1, -0.1), heading: LRV_HEADING,
    contacts: box4(0.08, 0.05), lying: true, small: true, source: 'ALSJ a15.clsout3: "beyond the back of the Rover"; place estimated', estimated: true,
  },
  {
    id: 'hammer', name: 'The hammer of the hammer-and-feather drop (the falcon feather beside it)', kind: 'tool', ...pt(300, 1.4, MESA), heading: 20,
    contacts: [[-0.5, 0], [0, 0], [0.5, 0]], lying: true, small: true, source: 'ALSJ a15.clsout3: left "under the MESA"; place estimated', estimated: true,
  },
  {
    id: 'flag15', name: 'The flag', kind: 'flag-standing', ...FLAG, heading: 45, contacts: [[0, 0]],
    source: 'ALSJ a15.clsout2: north of the Rover, "Hadley in the background", "ENE of the TV"; no figure found: place estimated', estimated: true,
  },
  {
    id: 'alsep15', name: 'ALSEP central station (Apollo 15)', kind: 'alsep-central', ...CS, heading: 90, contacts: box4(0.35, 0.3),
    source: `${LROC}: ALSEP 26.13406 N, 3.62991 E, -1924 m, +-0.5 m (MR: "approximately 110 meters (360 feet) west-northwest of the lunar module")`,
  },
  {
    id: 'pse15', name: 'Passive Seismic Experiment (Apollo 15), under its thermal skirt', kind: 'pse', ...PSE, heading: 90, contacts: box4(0.2, 0.2),
    source: `${LROC}: PSE 26.13411 N, 3.62980 E (MR: "approximately 2.7 meters (9 feet) west" of the central station)`,
  },
  {
    id: 'rtg15', name: 'SNAP-27 radioisotope generator', kind: 'rtg', ...pt(90, 3, CS), heading: 90, contacts: box4(0.2, 0.2),
    source: 'ALSJ a15.alsepoff 124:28:20: "the Power package 10 feet east of the Experiments package" (the plan)', estimated: true,
  },
  {
    id: 'lsm15', name: 'Lunar Surface Magnetometer', kind: 'lsm', ...pt(292.5, 15, CS), heading: 0, contacts: tri3(0.5),
    source: `${MR}: "approximately 15 meters (48 feet) west-northwest" of the central station`,
  },
  {
    id: 'sws15', name: 'Solar Wind Spectrometer', kind: 'sws', ...pt(0, 4, CS), heading: 0, contacts: box4(0.2, 0.2),
    source: `${MR}: "4 meters (13 feet) north" of the central station`,
  },
  {
    id: 'hfe15', name: 'Heat Flow Experiment electronics box', kind: 'hfe', ...HFE, heading: 90, contacts: box4(0.2, 0.12),
    source: `${MR}: "about 9 meters (30 feet) north-northeast" of the central station (PDS a15a_hfe: "9 meters north")`,
  },
  {
    id: 'hfe15-probe-1', name: 'Heat flow probe 1 (borestem 162 cm)', kind: 'hfe-probe', x: +(HFE.x + 4).toFixed(2), y: HFE.y, heading: 90,
    contacts: [[0, 0]], small: true, source: `${MR} / PDS a15a_hfe: "4 meters east of the box"`,
  },
  {
    id: 'hfe15-probe-2', name: 'Heat flow probe 2 (borestem 160 cm)', kind: 'hfe-probe', x: +(HFE.x - 4.5).toFixed(2), y: HFE.y, heading: 270,
    contacts: [[0, 0]], small: true, source: `${MR} / PDS a15a_hfe: "4.5 meters west of the box"`,
  },
  {
    id: 'side15', name: 'Suprathermal Ion Detector (SIDE)', kind: 'side', ...SIDE, heading: 0, contacts: tri3(0.25),
    source: `${MR}: "approximately 17 meters (55 feet) east-northeast" of the central station`,
  },
  {
    id: 'ccig15', name: 'Cold Cathode Ion Gauge', kind: 'ccig', ...pt(45, 0.6, SIDE), heading: 45, contacts: box4(0.1, 0.08), small: true,
    source: `${MR}: "about 0.3 meter (1 foot) northeast of the suprathermal ion detector" (drawn 0.6 m, clear of its legs)`,
  },
  {
    id: 'lrrr15', name: 'Laser Ranging Retroreflector (300 corner cubes, 105 x 65 cm)', kind: 'lrrr-300', ...LRRR, heading: 270, contacts: box4(0.55, 0.35),
    source: 'Laser ranging (ILRS; Wikipedia "List of retroreflectors on the Moon"): 26.1334 N, 3.6285 E; MR: "approximately 43 meters (140 feet) west-southwest" of the central station',
  },
];

// ---- Rover traverses (LRV navigation readouts, ALSJ: bearing TO the LM, km), biased "to the right" by about 8 deg (not corrected).
const ELBOW = ll(26.03, 3.6);
const ST1 = pt(90, 150, ELBOW);
const [ST2] = navPoints([[17, 3.9]]);
const [ST9] = navPoints([[88, 1.8]]);
const [ST10] = navPoints([[93, 2.0]]);
const ST9A: [number, number] = [ST10[0] + 30, ST10[1] - 320];
const EVA1_PARK = pt(135, 100);
const EVA1: [number, number][] = [[3, -8], [-300, -600], [-700, -1500], [-900, -2400], xy(ST1), ST2, [-400, -2500], [-150, -1200], [0, -200], xy(EVA1_PARK)];
const EVA2: [number, number][] = [xy(EVA1_PARK), [300, -1500], ...navPoints([[343, 5.0], [347, 5.0], [349, 4.7], [348, 3.0], [350, 3.3], [355, 1.5]]), [CS.x + 15, CS.y - 10], xy(EVA1_PARK)];
const EVA3: [number, number][] = [xy(EVA1_PARK), [-40, -20], [-600, -40], ST9, ST9A, ST10, [-1000, 20], [-300, 0], [60, -5], [LRV.x - 4, LRV.y - 1], [LRV.x, LRV.y]];

const RIM = 'ALSJ a15.rille: "about 350 meters deep in the area of Stations 9 and 10"; Wikipedia Rima Hadley: 1.21 km wide on average; the line a sketch through Stations 9A, 10 and Elbow (estimated)';
const IAU = (s: string) => `IAU Gazetteer (via Wikipedia): ${s} (+-250 m); depth estimated`;

export const APOLLO15: SiteData = {
  id: 'apollo15',
  name: 'Hadley Base',
  mission: 'Apollo 15',
  centreName: "Falcon's descent stage",
  body: 'moon',
  anchor: { ...ANCHOR, source: `${LROC}: 26.13239 N, 3.63330 E, -1931 m, +-1.0 m` },
  forwardBearing: 270,
  forwardSource: 'ALSJ a15.landing and a15.postland: +Z west ("12 o\'clock is west"); the exact yaw not recorded (taken as due west)',
  keepOut: 2000,
  discs: [
    { name: 'Falcon', x: 4, y: 0, radius: 45 },
    { name: 'the Apollo 15 ALSEP', x: -102, y: 46, radius: 45 },
    { name: 'the rover', x: 124, y: -18, radius: 30 },
  ],
  objects,
  craters: [
    // The crater Falcon's rear (-Z, east) and left (-Y, south) pads came down in: drawn as two overlapping bowls, one under each pad.
    { name: 'the pad crater (under the -Y pad)', x: 0.3, y: -4.4, radius: 2.8, depth: 0.9, rim: 0.15, source: `${MR} section 7 / ALSJ a15.landing: "a crater about 5 feet deep and 15 to 25 feet across", Falcon "right over the northwest rim"; shape estimated` },
    { name: 'the pad crater (under the -Z pad)', x: 4.4, y: -0.3, radius: 2.8, depth: 1.1, rim: 0.15, source: `${MR}: "rear and left foot pads came to rest in a shallow subdued crater"; shape estimated` },
    { name: 'Last', ...pt(135, 130), radius: 75, depth: 12, rim: 1.5, source: 'IAU 150 m (ALSJ "about 200 meters"); ALSJ a15.postland: "just northwest of Last Crater"; centre and depth estimated' },
    { name: 'Index', ...ll(26.1, 3.66), radius: 160, depth: 30, rim: 3, source: IAU('26.10 N, 3.66 E, 320 m') },
    { name: 'Rhysling', ...ll(26.07, 3.62), radius: 60, depth: 12, rim: 1.5, source: IAU('26.07 N, 3.62 E, 120 m') },
    { name: 'Earthlight', ...ll(26.06, 3.65), radius: 105, depth: 20, rim: 2, source: IAU('26.06 N, 3.65 E, 210 m') },
    { name: 'Scarp crater (Station 9)', x: ST9[0] + 60, y: ST9[1] - 40, radius: 75, depth: 15, rim: 2, source: 'ALSJ a15.trvsta9: "the 150-m crater"; beside Station 9 ("1.8 clicks at 088"); place and depth estimated' },
    { name: 'Rim crater (Station 10)', x: ST10[0] + 30, y: ST10[1], radius: 25, depth: 5, rim: 0.8, source: 'ALSJ a15.sta10: "about 60 meters across" (Scott), at "the very edge of the rille"; place and depth estimated' },
  ],
  channels: [
    {
      name: 'Hadley Rille', width: 1200, depth: 350, floor: 150, taper: 900, source: RIM,
      path: [[ST10[0] - 600, 4500], [ST10[0] - 600, ST10[1]], [ST9A[0] - 620, ST9A[1] - 800], [ELBOW.x - 700, ELBOW.y + 400], [ELBOW.x - 650, ELBOW.y - 300], [ELBOW.x - 1600, ELBOW.y - 1500], [ELBOW.x - 2600, ELBOW.y - 2400]],
    },
  ],
  level: {
    radius: 250, fade: 400,
    points: [
      { ...CS, elevation: -1924, source: `${LROC}: ALSEP -1924 m` },
      { ...PSE, elevation: -1924, source: `${LROC}: PSE -1924 m` },
      { ...LRV, elevation: -1928, source: `${LROC}: LRV -1928 m` },
    ],
  },
  walks: [
    { name: 'ladder round to the MESA (the hammer and the feather)', path: [[-4.6, 0.2], [-3.6, 2], [MESA.x - 0.6, MESA.y + 0.6]], stride: 0.7, passes: 3 },
    { name: 'LM to the flag', path: [[-3, 3], [3, 7], [FLAG.x - 0.4, FLAG.y - 0.4]], stride: 0.75, passes: 2 },
    { name: 'central station to the LRRR, the magnetometer and the SIDE', path: [[LRRR.x + 0.6, LRRR.y + 0.3], [CS.x - 1, CS.y], [CS.x - 13, CS.y + 6], [CS.x, CS.y - 1], [SIDE.x - 0.5, SIDE.y - 0.3]], stride: 0.8, passes: 2 },
    { name: 'the heat flow holes and the deep drill', path: [[HFE.x - 4.5, HFE.y], [HFE.x + 4, HFE.y]], stride: 0.7, passes: 4 },
    { name: 'round the descent stage (inspection)', path: [[-5.2, -1.5], [-3.5, -4.5], [0, -6.2], [3.6, -4.8], [6.2, 0], [3.8, 4.2], [0, 5.6], [-3.6, 4.0], [-5.2, 1.0]], stride: 0.7, passes: 2 },
  ],
  trampled: [
    { name: 'foot of the ladder', x: -5.0, y: 0, r: 2.4, n: 170 },
    { name: 'at the MESA', x: MESA.x, y: MESA.y, r: 2.0, n: 120 },
    { name: 'the rover unloaded, south-east (the SEQ bay side)', x: 5, y: -6, r: 2.8, n: 120 },
    { name: 'at the flag', ...FLAG, r: 1.5, n: 40 },
    { name: 'at the central station', x: CS.x, y: CS.y - 1.2, r: 2.6, n: 160 },
    { name: 'at the heat flow box', x: HFE.x, y: HFE.y - 1, r: 2.2, n: 90 },
    { name: 'at the LRRR', x: LRRR.x, y: LRRR.y + 0.9, r: 1.6, n: 50 },
    { name: 'at the rover, the last stop', x: LRV.x, y: LRV.y, r: 3, n: 110 },
  ],
  trails: [
    { name: 'EVA-1 rover tracks (south along the rille to Elbow and St. George)', path: EVA1, width: 1.3, albedo: 0.88, ruts: LRV_RUTS, source: 'ALSJ readouts; lines between estimated' },
    { name: 'EVA-2 rover tracks (the Apennine Front, Spur, Dune, the ALSEP)', path: EVA2, width: 1.3, albedo: 0.88, ruts: LRV_RUTS, source: 'ALSJ readouts (Stations 6, 6A, 7, 4); lines between estimated' },
    { name: 'EVA-3 rover tracks (Scarp crater, the rille rim, back to the last parking)', path: EVA3, width: 1.3, albedo: 0.88, ruts: LRV_RUTS, source: 'ALSJ readouts (Stations 9, 10); lines between estimated' },
  ],
  printClear: [
    { ...CS, r: 0.6 },
    { ...PSE, r: 0.8 },
    { ...LRRR, r: 0.7 },
    { ...LRV, r: 1.8 },
  ],
  printSeed: 0xa15,
  views: {
    falcon: { eye: [-14, 8, 1.7], look: [0, 0, 1.6], what: 'Falcon from the north-west: leaning back and to the south' },
    'rover15-tv': { eye: [LRV.x + 6, LRV.y - 5, 1.7], look: [LRV.x, LRV.y, 0.8], what: 'the rover at its last parking, looking back towards Falcon' },
    alsep15: { eye: [CS.x + 12, CS.y - 10, 2.2], look: [CS.x - 8, CS.y, 0.3], what: 'the Apollo 15 ALSEP, the LRRR beyond' },
    'rille-rim': { eye: [ST10[0] + 60, ST10[1], 2], look: [ST10[0] - 600, ST10[1], -300], what: 'Hadley Rille from its east rim near Station 10 (outside the drawn discs: the patch shows it)' },
    'rille-north': { eye: [ST10[0] + 40, ST10[1] - 250, 3], look: [ST10[0] - 600, ST10[1] + 3000, -200], what: 'along Hadley Rille northwards from its east rim near Station 9A' },
    'rille-floor': { eye: [ST10[0] - 600, ST10[1] + 200, 1.8], look: [ST10[0] - 600, ST10[1] + 2500, 20], what: 'on the floor of Hadley Rille, its walls either side, looking north' },
  },
  sources: [
    'LROC "Coordinates of lunar anthropogenic targets" (28 July 2016); Wagner et al., Icarus 283 (2017) 92-103',
    'Apollo 15 Mission Report, sections 4 and 7 (apollojournals.org/alsj/a15/a15mr-4.htm)',
    'Apollo Lunar Surface Journal, Apollo 15 (a15.landing, a15.postland, a15.alsepoff, a15.trvlm1, a15.clsout2, a15.clsout3, a15.sta2, a15.trvsta6, a15.sta6a, a15.spur, a15.trvsta9, a15.sta10, a15.rille)',
    'PDS Apollo 15 heat flow document a15a_hfe; ILRS retroreflector positions',
    'IAU Gazetteer of Planetary Nomenclature via Wikipedia (Last, Index, Earthlight, Rhysling, Elbow, Rima Hadley)',
  ],
};
