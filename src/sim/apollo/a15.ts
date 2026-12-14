// Apollo 15: Falcon's descent stage at Hadley-Apennine, 30 July - 2 August
// 1971; David Scott and James Irwin. Draft site data (shape: ./draft.ts;
// frame and conventions as sim/apollo11.ts).
//
// SOURCES (short names used below)
//   LROC16   LROC "Coordinates of Lunar Anthropogenic Targets", 28 July 2016
//            (lroc.im-ldi.com/data/support/downloads/2016_LROC_Coordinates_of_Human_Features.pdf),
//            Wagner et al., Icarus 283 (2017) 92-103: LM, ALSEP, PSE, LRV.
//   MR       Apollo 15 Mission Report section 4 (apollojournals.org/alsj/a15/a15mr-4.htm):
//            each ALSEP instrument's distance and direction from the central station.
//   ALSJ     Apollo Lunar Surface Journal, apollojournals.org/alsj/a15/ (pages named per item).
//   ILRS     Lunar laser ranging retroreflector position 26.1334 N, 3.6285 E
//            (ilrs.gsfc.nasa.gov; Wikipedia "List of retroreflectors on the Moon");
//            frame not stated, but 45 m at 245 deg from the LROC central station
//            against the MR's "43 meters ... west-southwest".
//   PDS      a15a_hfe (pds-geosciences.wustl.edu document_a15/instruments).
//   IAU      IAU Gazetteer crater centres (1 arcminute, +-250 m) and diameters, via Wikipedia.
import {
  LM_PADS, LRV_WHEELS, box4, cm, navPoints, out, siteRadius, xyFrom,
  type DraftDrive, type DraftObject, type SiteDataDraft,
} from './draft';

const LM = { lat: 26.13239, lon: 3.63330, elevation: -1931 };
const R = siteRadius({ lm: LM });
const ll = (lat: number, lon: number) => {
  const p = xyFrom(LM.lat, LM.lon, R, lat, lon);
  return { x: cm(p.x), y: cm(p.y) };
};
const LR = (lat: number, lon: number) => ({ ...ll(lat, lon), fix: { lat, lon, frame: 'LROC16' } });
const pt = (b: number, r: number, x = 0, y = 0) => {
  const p = out(b, r, x, y);
  return { x: cm(p.x), y: cm(p.y) };
};

/** +Z (hatch, ladder, windows) faces west (ALSJ a15.postland: "12 o'clock is west"); the exact yaw is not recorded. */
const FORWARD = 270;
const CS = ll(26.13406, 3.62991);
const LRV_PARK = ll(26.13174, 3.63803);
const LRV_HEADING = 285;
const HFE = pt(22.5, 9, CS.x, CS.y);
const SIDE = pt(67.5, 17, CS.x, CS.y);
/** The MESA (quadrant 4: between +Z west and +Y north), where the hammer and the feather were left. */
const MESA = pt(315, 2.9);
const behindLRV = (d: number, side = 0) => {
  const b = pt(LRV_HEADING + 180, d, LRV_PARK.x, LRV_PARK.y);
  return pt(LRV_HEADING + 90, side, b.x, b.y);
};

const OBJECTS: DraftObject[] = [
  {
    id: 'descent-stage', name: "Falcon's descent stage, leaning back and to the south", kind: 'descent-stage', x: 0, y: 0, heading: FORWARD, contacts: LM_PADS,
    fix: { lat: LM.lat, lon: LM.lon, frame: 'LROC16' },
    source: 'LROC16: 26.13239, 3.63330, elevation -1931 m (+-1.0 m); +Z west (ALSJ a15.landing: "the plus-Z (west) and the plus-Y (north) footpads touched about simultaneously")',
    basis: 'measured',
  },
  {
    id: 'lrv', name: 'Lunar Roving Vehicle, parked for the lift-off television', kind: 'lrv', ...LR(26.13174, 3.63803), heading: LRV_HEADING, contacts: LRV_WHEELS,
    source: 'LROC16: 26.13174, 3.63803 (131 m at 099 deg; plan: "100 meters east of the LM on a heading of 96"); heading estimated from ALSJ a15.clsout3: ' +
      '"Dave parked the Rover facing slightly to the right of the LM" (the LM lies at 279 deg from it). A Bible left propped against the hand controller, a dust brush on the seat', basis: 'measured',
  },
  {
    id: 'fallen-astronaut', name: 'Fallen Astronaut figure (8.5 cm, aluminium)', kind: 'other', ...behindLRV(1.9, 0.3), heading: 0, contacts: [[0, 0]], lying: true, small: true,
    source: 'Scott (1971 debrief): "we put it right by the Rover"; ALSJ clsout3 (frame 11902): the plaque "beyond the back of the Rover"; place estimated', basis: 'estimated',
  },
  {
    id: 'memorial-plaque', name: 'Memorial plaque (14 names)', kind: 'other', ...behindLRV(2.1, -0.1), heading: LRV_HEADING, contacts: box4(0.09, 0.05), lying: true, small: true,
    source: 'ALSJ a15.clsout3: "beyond the back of the Rover"; place estimated', basis: 'estimated',
  },
  {
    id: 'hammer', name: 'Geology hammer, dropped with the feather (the falling-bodies demonstration)', kind: 'tool', ...pt(300, 1.4, MESA.x, MESA.y), heading: 20, contacts: box4(0.2, 0.03), lying: true, small: true,
    source: 'ALSJ a15.clsout3: hammer and feather left "under the MESA"; place estimated', basis: 'estimated',
  },
  {
    id: 'flag', name: 'The flag', kind: 'flag', x: 9, y: 9, heading: 0, contacts: [[0, 0]],
    source: 'Not found as a figure. ALSJ a15.clsout2: Capcom "come around north of the Rover there to deploy it", Irwin "Have Hadley in the background" (NE), the flag "ENE of the TV" (the rover then parked by the LM); place estimated', basis: 'estimated',
  },
  // ---- ALSEP: central station and PSE LROC16; the rest MR distances and directions from the central station.
  {
    id: 'alsep-central', name: 'ALSEP central station', kind: 'alsep-central', ...LR(26.13406, 3.62991), heading: 90, contacts: box4(0.33, 0.22),
    source: 'LROC16: 26.13406, 3.62991, elevation -1924 m (+-0.5 m); MR: "approximately 110 meters (360 feet) west-northwest of the lunar module"; facing estimated', basis: 'measured',
  },
  {
    id: 'pse', name: 'Passive Seismic Experiment', kind: 'pse', ...LR(26.13411, 3.62980), heading: 90, contacts: box4(0.28, 0.28),
    source: 'LROC16: 26.13411, 3.62980 (MR: "approximately 2.7 meters (9 feet) west" of the central station)', basis: 'measured',
  },
  {
    id: 'rtg', name: 'SNAP-27 radioisotope generator', kind: 'rtg', ...pt(90, 3, CS.x, CS.y), heading: 0, contacts: box4(0.22, 0.22),
    source: 'ALSJ a15.alsepoff 124:28:20: "the Power package 10 feet east of the Experiments package" (plan)', basis: 'estimated',
  },
  {
    id: 'lsm', name: 'Lunar Surface Magnetometer', kind: 'lsm', ...pt(292.5, 15, CS.x, CS.y), heading: 0, contacts: [[0.6, 0], [-0.3, 0.52], [-0.3, -0.52]],
    source: 'MR: "approximately 15 meters (48 feet) west-northwest" of the central station', basis: 'derived',
  },
  {
    id: 'sws', name: 'Solar Wind Spectrometer', kind: 'sws', ...pt(0, 4, CS.x, CS.y), heading: 0, contacts: box4(0.2, 0.2),
    source: 'MR: "4 meters (13 feet) north" of the central station', basis: 'derived',
  },
  {
    id: 'hfe', name: 'Heat Flow Experiment electronics box', kind: 'other', ...HFE, heading: 90, contacts: box4(0.25, 0.15),
    source: 'MR: "about 9 meters (30 feet) north-northeast" of the central station (PDS a15a_hfe: "9 meters north")', basis: 'derived',
  },
  {
    id: 'hfe-probe-1', name: 'Heat flow probe 1 (borestem 162 cm)', kind: 'hfe-probe', x: cm(HFE.x + 4), y: HFE.y, heading: 90, contacts: [[0, 0]], small: true,
    source: 'MR / PDS a15a_hfe: "4 meters east of the box"', basis: 'derived',
  },
  {
    id: 'hfe-probe-2', name: 'Heat flow probe 2 (borestem 160 cm)', kind: 'hfe-probe', x: cm(HFE.x - 4.5), y: HFE.y, heading: 270, contacts: [[0, 0]], small: true,
    source: 'MR / PDS a15a_hfe: "4.5 meters west of the box"', basis: 'derived',
  },
  {
    id: 'side', name: 'Suprathermal Ion Detector', kind: 'side', ...SIDE, heading: 0, contacts: [[0.25, 0], [-0.15, 0.22], [-0.15, -0.22]],
    source: 'MR: "approximately 17 meters (55 feet) east-northeast" of the central station', basis: 'derived',
  },
  {
    id: 'ccig', name: 'Cold Cathode Ion Gauge', kind: 'side', ...pt(45, 0.3, SIDE.x, SIDE.y), heading: 0, contacts: box4(0.08, 0.08), small: true,
    source: 'MR: "about 0.3 meter (1 foot) northeast of the suprathermal ion detector"', basis: 'derived',
  },
  {
    id: 'lrrr', name: 'Laser Ranging Retroreflector (300 corner cubes, 105 x 65 cm)', kind: 'lrrr', ...ll(26.1334, 3.6285), heading: 270, contacts: box4(0.55, 0.4),
    source: 'ILRS / Wikipedia: 26.1334 N, 3.6285 E (frame not stated); MR: "approximately 43 meters (140 feet) west-southwest" of the central station; LROC post 153: 105 x 65 cm', basis: 'derived',
  },
];

// ---- Rover traverses: LRV navigation readouts (bearing TO the LM, km; ALSJ), biased "to the right" by about 8 deg (not corrected).
const ELBOW = ll(26.03, 3.60);
const ST1 = pt(90, 150, ELBOW.x, ELBOW.y);
const [ST2] = navPoints([[17, 3.9]]);
const [ST9] = navPoints([[88, 1.8]]);
const [ST10] = navPoints([[93, 2.0]]);
const ST9A: [number, number] = [ST10[0] + 30, ST10[1] - 320];
const EVA1_PARK = pt(135, 100);
const DRIVES: DraftDrive[] = [
  {
    name: 'EVA-1: south along the rille\'s edge to Elbow (Station 1) and St. George (Station 2), back to the LM',
    path: [[3, -8], [-300, -600], [-700, -1500], [-900, -2400], [ST1.x, ST1.y], ST2, [-400, -2500], [-150, -1200], [0, -200], [EVA1_PARK.x, EVA1_PARK.y]],
    passes: 1, source: 'MR: "south along the edge of the rille to Elbow Crater (station 1...)", then "near St. George Crater (station 2)"; Station 2 readout "017 ... 3.9" (ALSJ a15.sta2); ' +
      'Station 1 on "the east flank of Elbow" (IAU 26.03, 3.60); end "about 100 m ... southeast of the SEQ Bay, facing northwest" (a15.trvlm1); the line estimated', basis: 'estimated',
  },
  {
    name: 'EVA-2: south to the Apennine Front (Stations 6, 6A, 7 Spur), Dune (Station 4), the ALSEP (Station 8)',
    path: [[EVA1_PARK.x, EVA1_PARK.y], [300, -1500], ...navPoints([[343, 5.0], [347, 5.0], [349, 4.7], [348, 3.0], [350, 3.3], [355, 1.5]]), [CS.x + 15, CS.y - 10], [EVA1_PARK.x, EVA1_PARK.y]],
    passes: 1, source: 'ALSJ readouts: Station 6 "195, 343, 06.5, 05.0", 6A "287, 347, 06.9, 05.0", 7 "290, 349, 7.3, 4.7" (nav error about 290 m), Dune 348/3.0 and 350/3.3; the lines estimated', basis: 'derived',
  },
  {
    name: 'EVA-3: west to Scarp crater (Station 9), the rille rim (9A, 10), back east across the mare to the VIP site',
    path: [[EVA1_PARK.x, EVA1_PARK.y], [-600, -40], ST9, ST9A, ST10, [-1000, 20], [-300, 0], [LRV_PARK.x, LRV_PARK.y]],
    passes: 1, source: 'ALSJ: Station 9 "1.8 clicks at 088"; Station 10 "heading 310, (bearing) 093, (distance) 02.8, (range) 02.0"; 9A placed 0.3 km south of 10 (plan: 10 "0.3 km north of 9a"); MR: "east across the mare to the lunar module"', basis: 'derived',
  },
];

export const A15: SiteDataDraft = {
  id: 'a15',
  mission: 'Apollo 15',
  lmName: 'Falcon',
  siteName: 'Hadley Base',
  lm: { ...LM, source: 'LROC16 (Wagner et al. 2017): 26.13239, 3.63330, elevation -1931 m, +-1.0 m' },
  frames: { LROC16: { lat: LM.lat, lon: LM.lon, source: 'LROC 2016 coordinates (Wagner et al. 2017)' } },
  forwardBearing: FORWARD,
  forwardSource: 'ALSJ a15.landing and a15.postland: +Z west ("12 o\'clock is west"); exact yaw not found: 270 taken (the planned approach azimuth was 091)',
  forwardBasis: 'estimated',
  tilt: {
    deg: 11.0, toward: 141,
    source: 'MR (ALSJ a15.landing): "came to rest with the spacecraft titled back 6.9 degrees and to the left (south) 8.6 degrees", "landed right over the northwest rim of a crater about 5 feet deep and 15 to 25 feet across"; ' +
      'the forward footpad "was off the surface in the final rest position" (a15mr-7). Combined 11.0 deg towards bearing 141 (derived)',
    basis: 'measured',
  },
  keepOut: 2000,
  // Holds the LM, the ALSEP (105 m WNW) and the rover (131 m E).
  disc: { x: 10, y: 15, r: 150 },
  objects: OBJECTS,
  craters: [
    {
      name: 'The pad crater (Falcon\'s rear and south footpads in it)', x: 2.6, y: -2.6, radius: 3.8, depth: 1.5, rim: 0.2, underLm: true,
      source: 'MR: "a crater about 5 feet deep and 15 to 25 feet across", Falcon "right over the northwest rim"; "rear and left foot pads came to rest in a shallow subdued crater"; ' +
        'centre placed between the -Z (east) and -Y (south) pads, both on its inner wall about 0.4 m low (estimate). That gives only some 4 deg: the measured 11 deg (tilt) must be imposed, ' +
        'the struts having stroked unevenly', basis: 'estimated',
    },
    {
      name: 'Last', ...pt(135, 130), radius: 75, depth: 12, rim: 1.5,
      source: 'IAU 150 m (ALSJ editor "about 200 meters"); ALSJ a15.postland: "He is just northwest of Last Crater"; IAU centre 26.13, 3.64 (+-250 m); centre and depth estimated', basis: 'estimated',
    },
    {
      name: 'Index', ...ll(26.10, 3.66), radius: 160, depth: 30, rim: 3,
      source: 'IAU 26.10, 3.66 (+-250 m), 320 m; depth estimated', basis: 'derived',
    },
    {
      name: 'Rhysling (Station 3 about 125 m west of it)', ...ll(26.07, 3.62), radius: 60, depth: 12, rim: 1.5,
      source: 'IAU 26.07, 3.62 (+-250 m), 120 m; depth estimated', basis: 'derived',
    },
    {
      name: 'Earthlight', ...ll(26.06, 3.65), radius: 105, depth: 20, rim: 2,
      source: 'IAU 26.06, 3.65 (+-250 m), 210 m; depth estimated', basis: 'derived',
    },
    {
      name: 'Scarp crater (Station 9)', x: ST9[0] + 60, y: ST9[1] - 40, radius: 75, depth: 15, rim: 2,
      source: 'ALSJ a15.trvsta9: "the 150-m crater"; Station 9 "1.8 clicks at 088"; placed beside the station, estimate', basis: 'estimated',
    },
    {
      name: 'Rim crater (Station 10, at the rille\'s edge)', x: ST10[0] - 40, y: ST10[1], radius: 25, depth: 5, rim: 0.8,
      source: 'ALSJ a15.sta10: Scott "about 60 meters across" (editor about 45 m); "the very edge of the rille"; placed beside Station 10, estimate', basis: 'estimated',
    },
  ],
  walks: [
    { name: 'ladder round to the MESA (the hammer and the feather)', path: [[-4.6, 0], [-3.6, 2], [MESA.x - 0.6, MESA.y + 0.6]], stride: 0.7, passes: 3, source: 'Estimated', basis: 'estimated' },
    { name: 'LM to the flag', path: [[-3, 3], [3, 7], [9, 9]], stride: 0.75, passes: 2, source: 'Estimated', basis: 'estimated' },
    { name: 'the ALSEP: central station to the LRRR, the magnetometer and the SIDE', path: [[CS.x - 30, CS.y - 25], [CS.x, CS.y], [CS.x - 14, CS.y + 6], [CS.x, CS.y], [SIDE.x, SIDE.y]], stride: 0.8, passes: 2, source: 'MR positions', basis: 'derived' },
    { name: 'heat flow holes (drilling, the deep core)', path: [[HFE.x - 4.5, HFE.y], [HFE.x + 4, HFE.y]], stride: 0.7, passes: 4, source: 'MR / PDS a15a_hfe', basis: 'derived' },
  ],
  trampled: [
    { name: 'foot of the ladder', x: -4.8, y: 0, r: 2.6, n: 200 },
    { name: 'at the MESA', x: MESA.x, y: MESA.y, r: 2, n: 120 },
    { name: 'the LRV unloading, south-east (the SEQ bay side)', x: 4, y: -5, r: 3, n: 120 },
    { name: 'at the flag', x: 9, y: 9, r: 1.6, n: 50 },
    { name: 'ALSEP central station', x: CS.x, y: CS.y, r: 5, n: 280 },
    { name: 'heat flow and the deep drill', x: HFE.x, y: HFE.y, r: 5, n: 220 },
    { name: 'at the VIP site (the LRV, the Fallen Astronaut)', x: LRV_PARK.x, y: LRV_PARK.y, r: 3, n: 90 },
  ],
  drives: DRIVES,
  landmarks: [
    {
      name: 'Hadley Rille', x: ST10[0] - 600, y: ST10[1], size: 1200, relief: 350,
      line: [[ST10[0] - 600, 3000], [ST10[0] - 600, ST10[1]], [ST9A[0] - 620, ST9A[1] - 800], [ELBOW.x - 700, ELBOW.y + 400], [ELBOW.x - 600, ELBOW.y - 300], [ELBOW.x - 1600, ELBOW.y - 1500]],
      note: 'A sinuous channel about 1.2 km wide and about 350 m deep by Stations 9-10, its east rim about 1.8-2 km west of the LM (Stations 9A and 10 on it); runs about north-south past the site, bends at Elbow (3 km SSW) to run south-west. ' +
        'Rim slope 3-4 deg, then "25 degrees into the bottom" (Scott). The centre line here is a sketch (estimated) through the stations and Elbow',
      source: 'ALSJ a15.rille: "about 350 meters deep in the area of Stations 9 and 10"; Wikipedia Rima Hadley: average 1.21 km wide; LROC post 491: "a mere 2 kilometers from Hadley Rille"', basis: 'estimated',
    },
    { name: 'Mons Hadley Delta (summit)', ...ll(25.72, 3.71), relief: 3600, note: 'rises 3.6 km above the plain; the foot of the Apennine Front about 3.5-4 km south (Station 2 at 3.9 km); Station 6A on an 18 deg slope (LROC); Station 6 90-100 m above the mare (PSR, unverified)', source: 'Wikipedia Mons Hadley Delta; ALSJ; LROC', basis: 'derived' },
    { name: 'St. George crater', ...ll(25.96, 3.54), size: 2420, note: 'on the Front\'s slope, about 5.7 km SW', source: 'IAU', basis: 'derived' },
    { name: 'Elbow crater (Station 1)', ...ELBOW, size: 340, note: 'at the rille\'s bend, about 3.2 km SSW (MR: "a 400-m-diameter crater")', source: 'IAU 26.03, 3.60', basis: 'derived' },
    { name: 'Dune crater (Station 4)', ...ll(26.04, 3.66), size: 380, note: 'about 2.9 km S', source: 'IAU', basis: 'derived' },
    { name: 'Spur crater (Station 7; the Genesis Rock)', ...(() => { const [p] = navPoints([[349, 4.4]]); return { x: p[0], y: p[1] }; })(), size: 100, relief: 18, note: '"100 meters across and 15 to 20 deep", about 4.4 km from the LM on the Front', source: 'ALSJ a15.spur', basis: 'derived' },
    { name: 'Bridge crater', ...ll(26.04, 3.51), size: 690, note: 'on the rille, about 4.6 km SW', source: 'IAU', basis: 'derived' },
  ],
  terrain: [
    'Falcon stands 11 deg over (back 6.9, south 8.6): the steepest of all the Apollo landings, her rear and south pads in a 5-7 m crater on the north-west rim of which she landed, the forward pad off the ground. The descent stage cannot be seated by its pads\' least-squares plane on a smooth ground: either the pad crater is pressed in (craters above) or the tilt is imposed.',
    'Hadley Rille, 1.2 km wide and about 350 m deep with 25 deg walls, lies 1.8-2 km west: nothing of it is in the game height map (about 3.8 km a pixel). It needs pressing in as a channel along a centre line (landmarks: Hadley Rille, line) before Stations 9A-10 make sense; a ship landed "on the rim" today would sit on flat ground.',
    'The Apennine Front rises 3-4 km within 4-12 km south and east (Hadley Delta, St. George on its slope, Station 6A on 18 deg); the height map shows it only coarsely (+380 m 4.5 km south).',
    'The landing autopilot\'s approach (Falcon came in over the Apennines from the east at azimuth 091, steeply) clears 4-5 km peaks: worth checking the descent profile against the Front and Mons Hadley.',
    'The game height map reads -1925 m at the LM against LROC -1931 m: close.',
  ],
  sources: [
    'LROC Coordinates of Lunar Anthropogenic Targets, 28 July 2016 (Wagner et al., Icarus 283, 2017, 92-103)',
    'Apollo 15 Mission Report, section 4 (apollojournals.org/alsj/a15/a15mr-4.htm) and section 7 (a15mr-7)',
    'Apollo Lunar Surface Journal, Apollo 15: apollojournals.org/alsj/a15/ (a15.landing, a15.postland, a15.alsepoff, a15.trvlm1, a15.clsout2, a15.clsout3, a15.sta2, a15.trvsta6, a15.sta6a, a15.spur, a15.trvsta9, a15.sta10, a15.rille)',
    'PDS Apollo 15 heat flow document a15a_hfe (pds-geosciences.wustl.edu)',
    'ILRS Apollo retroreflector positions (ilrs.gsfc.nasa.gov)',
    'IAU Gazetteer of Planetary Nomenclature via Wikipedia (Last, Index, Earthlight, Rhysling, Dune, Elbow, St. George, Bridge, Rima Hadley, Mons Hadley Delta)',
  ],
};
