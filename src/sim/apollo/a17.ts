// Apollo 17: Challenger's descent stage in the valley of Taurus-Littrow,
// 11-14 December 1972; Eugene Cernan and Harrison Schmitt. Draft site data
// (shape: ./draft.ts; frame and conventions as sim/apollo11.ts).
//
// SOURCES (short names used below)
//   LROC16   LROC "Coordinates of Lunar Anthropogenic Targets", 28 July 2016
//            (Wagner et al., Icarus 283, 2017): LM 20.1911, 30.7723, -2626 m.
//   HAASE19  Haase, Wählisch, Gläser, Oberst, Robinson, "Coordinates and Maps
//            of the Apollo 17 Landing Site", Earth and Space Science 6 (2019),
//            doi 10.1029/2018EA000408 (elib.dlr.de/131963): every ALSEP
//            instrument, the geophones, the explosive packages, the flag, the
//            LRV and each station's rover parking, better than +-1 m (ALSEP
//            +-0.5 m). Its frame is tied to the Davies & Colvin central
//            station and sits about 18 m from LROC16's (its LM 20.19091,
//            30.77168), so offsets are taken from its own LM and added to
//            LROC16's: its LM to central station (192.4 W, 35.8 N) agrees with
//            LROC16's (193.5 W, 36.4 N) to about a metre.
//   ALSJ     Apollo Lunar Surface Journal, apollojournals.org/alsj/a17/ (pages named per item).
//   PP1080   USGS Professional Paper 1080 (Wolfe et al. 1981), pubs.usgs.gov/pp/1080/report.pdf.
//   PDS      Apollo 17 ALSEP instrument documents, pds-geosciences.wustl.edu
//            urn-nasa-pds-apollodoc document_a17/instruments (a17a_hfe, a17a_leam, a17a_lsg).
//   IAU      IAU Gazetteer crater centres (to 0.01 deg, about +-300 m, older frame) and diameters.
import {
  LM_PADS, LRV_WHEELS, box4, cm, out, siteRadius, xyFrom,
  type DraftDrive, type DraftObject, type SiteDataDraft,
} from './draft';

const LM = { lat: 20.1911, lon: 30.7723, elevation: -2626 };
const R = siteRadius({ lm: LM });
/** Haase et al. 2019's LM: offsets of anything in their tables are taken from it. */
const H = { lat: 20.19091, lon: 30.77168 };
const hz = (lat: number, lon: number) => {
  const p = xyFrom(H.lat, H.lon, R, lat, lon);
  return { x: cm(p.x), y: cm(p.y) };
};
const ll = (lat: number, lon: number) => {
  const p = xyFrom(LM.lat, LM.lon, R, lat, lon);
  return { x: Math.round(p.x), y: Math.round(p.y) };
};
const HF = (lat: number, lon: number) => ({ ...hz(lat, lon), fix: { lat, lon, frame: 'HAASE19' } });

/** +Z (forward hatch, ladder) faces west: ALSJ a17.alsepoff: "The forward strut, plus-Z, is the west strut". The exact yaw is not recorded. */
const FORWARD = 270;
const CS = hz(20.19209, 30.76492);
const LRV_PARK = hz(20.18948, 30.77634);
const HFE = hz(20.19240, 30.76497);
const SEP = hz(20.19179, 30.77620);

const OBJECTS: DraftObject[] = [
  {
    id: 'descent-stage', name: "Challenger's descent stage", kind: 'descent-stage', x: 0, y: 0, heading: FORWARD, contacts: LM_PADS,
    fix: { lat: LM.lat, lon: LM.lon, frame: 'LROC16' },
    source: 'LROC16: 20.1911, 30.7723, elevation -2626 m; +Z west (ALSJ a17.alsepoff); the plaque on the ladder (+Z) strut, its cover dropped at the ladder\'s foot (ALSJ clsout3)',
    basis: 'measured',
  },
  {
    id: 'lrv', name: 'Lunar Roving Vehicle, parked for the lift-off television', kind: 'lrv', ...HF(20.18948, 30.77634), heading: 255, contacts: LRV_WHEELS,
    source: 'HAASE19 Table 3: 20.18948, 30.77634 (139.5 m at 108 deg; LROC16 agrees within 2 m); heading estimated from ALSJ clsout3: "pointed a little bit south of west ... ' +
      'in the general direction of the LM"; the high-gain\'s bore sight "over the batteries" (Earth in the south-western sky). The replacement fender went home', basis: 'measured',
  },
  {
    id: 'flag', name: 'The flag (standing; turned to point north by the ascent exhaust)', kind: 'flag', ...HF(20.19151, 30.77149), heading: 0, contacts: [[0, 0]],
    source: 'HAASE19: 20.19151, 30.77149 (19 m at 343 deg); ALSJ alsepoff: "the flag is pointing north ... before the launch ... pointing east"', basis: 'measured',
  },
  {
    id: 'tge', name: 'Traverse Gravimeter Experiment, thrown away (bright blue)', kind: 'other', x: cm(LRV_PARK.x - 12), y: cm(LRV_PARK.y - 10), heading: 40, contacts: box4(0.25, 0.2), lying: true, small: true,
    source: 'ALSJ clsout3: "Gene throws the gravimeter toward the southwest ... It lands out of sight, behind the Rover" (AS17-145-22197); place estimated', basis: 'estimated',
  },
  {
    id: 'sep-transmitter', name: 'Surface Electrical Properties transmitter', kind: 'sep-transmitter', ...HF(20.19179, 30.77620), heading: 0, contacts: box4(0.25, 0.25),
    source: 'HAASE19: 20.19179, 30.77620 (131 m at 078 deg); LROC16 20.1920, 30.7768 agrees within 2 m', basis: 'measured',
  },
  ...([['east', 90, 1], ['west', 270, 2], ['north', 0, 4], ['south', 180, 3]] as const).map(([dir, b, reel]): DraftObject => {
    const p = out(b, 17.5, SEP.x, SEP.y);
    return {
      id: `sep-antenna-${dir}`, name: `SEP antenna, ${dir} arm (reel ${reel}), 35 m of wire on the ground`, kind: 'sep-antenna', x: cm(p.x), y: cm(p.y), heading: b,
      contacts: [[-17.5, 0], [17.5, 0]], lying: true, small: true,
      source: 'ALSJ a17.trvlm1: "the four 35-meter-long arms of the SEP transmitter antenna" laid along "N-S and E-W tracks"; "The number 2 reel is the west arm and number 4 is the north arm. Number 1 is the east arm, and number 3 is the south arm."',
      basis: 'derived',
    };
  }),
  // ---- ALSEP (HAASE19 Table 3, measured).
  {
    id: 'alsep-central', name: 'ALSEP central station', kind: 'alsep-central', ...HF(20.19209, 30.76492), heading: 270, contacts: box4(0.33, 0.22),
    source: 'HAASE19: 20.19209, 30.76492 (LROC16 20.1923, 30.7655: the same offset within 1 m); facing estimated', basis: 'measured',
  },
  {
    id: 'rtg', name: 'SNAP-27 radioisotope generator', kind: 'rtg', ...HF(20.19214, 30.76503), heading: 0, contacts: box4(0.22, 0.22),
    source: 'HAASE19: 20.19214, 30.76503 (3.5 m at 064 deg from the central station)', basis: 'measured',
  },
  {
    id: 'hfe', name: 'Heat Flow Experiment electronics box', kind: 'other', ...HF(20.19240, 30.76497), heading: 90, contacts: box4(0.25, 0.15),
    source: 'HAASE19: 20.19240, 30.76497 (9.5 m north of the central station; PDS a17a_hfe says 12.3 m)', basis: 'measured',
  },
  {
    id: 'hfe-probe-1', name: 'Heat flow probe 1 (hole 2.5 m deep)', kind: 'hfe-probe', x: cm(HFE.x + 5.7), y: HFE.y, heading: 90, contacts: [[0, 0]], small: true,
    source: 'PDS a17a_hfe: "the hole for probe 1 drilled 5.7 meters east of the box"', basis: 'derived',
  },
  {
    id: 'hfe-probe-2', name: 'Heat flow probe 2 (hole 2.5 m deep)', kind: 'hfe-probe', x: cm(HFE.x - 5.4), y: HFE.y, heading: 270, contacts: [[0, 0]], small: true,
    source: 'PDS a17a_hfe: "the probe 2 hole drilled 5.4 meters west of the box"', basis: 'derived',
  },
  {
    id: 'lace', name: 'Lunar Atmospheric Composition Experiment', kind: 'lace', ...HF(20.19226, 30.76536), heading: 270, contacts: box4(0.2, 0.2),
    source: 'HAASE19: 20.19226, 30.76536; Schmitt (ALSJ 119:31:28): "the arrow ... is east/west, pointing west"', basis: 'measured',
  },
  {
    id: 'leam', name: 'Lunar Ejecta and Meteorites experiment', kind: 'leam', ...HF(20.19191, 30.76515), heading: 65, contacts: box4(0.2, 0.15),
    source: 'HAASE19: 20.19191, 30.76515; PDS a17a_leam: "The East sensor pointed 25 degrees north of east"', basis: 'measured',
  },
  {
    id: 'lsg', name: 'Lunar Surface Gravimeter (sunshade to the south)', kind: 'lsg', ...HF(20.19221, 30.76463), heading: 180, contacts: [[0.25, 0], [-0.15, 0.22], [-0.15, -0.22]],
    source: 'HAASE19: 20.19221, 30.76463; ALSJ 119:21:37: "the sunshade will be facing south"', basis: 'measured',
  },
  {
    id: 'lsp', name: 'Lunar Seismic Profiling item (listed as "LSP" by Haase et al., not described)', kind: 'other', ...HF(20.19236, 30.76464), heading: 0, contacts: box4(0.15, 0.15), small: true,
    source: 'HAASE19 Table 3: 20.19236, 30.76464', basis: 'measured',
  },
  {
    id: 'geophone-module', name: 'LSPE geophone module', kind: 'lspe-geophone', ...HF(20.19177, 30.76495), heading: 0, contacts: box4(0.15, 0.1), small: true,
    source: 'HAASE19: "The Geophone module (G/M) was deployed 9.8 m south of the ALSEP central station"', basis: 'measured',
  },
  ...([[1, 20.19202, 30.76669], [2, 20.19147, 30.76322], [3, 20.19085, 30.76510], [4, 20.18902, 30.76555]] as const).map(([n, la, lo]): DraftObject => ({
    id: `geophone-${n}`, name: `LSPE geophone ${n} and its orange flag`, kind: 'lspe-geophone', ...HF(la, lo), heading: 0, contacts: [[0, 0]], small: true,
    source: `HAASE19 Table 3: ${la}, ${lo} (T-shaped array; ALSJ 119:26:27 the orange geophone flags)`, basis: 'measured',
  })),
];

// ---- Rover traverses: station parkings and the explosive packages are measured (HAASE19 Tables 5-14); the lines between them are estimated.
const st = (lat: number, lon: number): [number, number] => {
  const p = hz(lat, lon);
  return [Math.round(p.x), Math.round(p.y)];
};
const ST1 = st(20.15690, 30.78653), ST2 = st(20.09916, 30.53033), ST3 = st(20.17402, 30.56556), ST4 = st(20.21532, 30.62427), ST5 = st(20.18572, 30.72611);
const ST6 = st(20.28993, 30.79997), ST7 = st(20.29104, 30.81714), ST8 = st(20.27663, 30.87753), ST9 = st(20.23141, 30.83264);
const EP = (lat: number, lon: number) => st(lat, lon);
const DRIVES: DraftDrive[] = [
  {
    name: 'EVA-1: the SEP site tracks (a cross of ruts east of the LM for the antenna)',
    path: [[SEP.x - 30, SEP.y], [SEP.x + 70, SEP.y], ...[out(210, 100, SEP.x + 70, SEP.y)].map((p) => [Math.round(p.x), Math.round(p.y)] as [number, number]),
      [Math.round(SEP.x + 20), Math.round(SEP.y - 87 + 200)]],
    passes: 1, source: 'ALSJ a17.trvlm1 (planned): east 100 m, heading 210 for 100 m, then north 200 m, "a cross of Rover tracks intersecting about 50 meters east of the SEP transmitter"', basis: 'estimated',
  },
  {
    name: 'EVA-1: LM to Station 1 (Steno) and back, placing EP-7 and EP-6',
    path: [[0, -10], EP(20.17226, 30.78458), EP(20.15700, 30.78653), ST1, [300, -600], [CS.x + 10, CS.y], [0, 10]],
    passes: 1, source: 'HAASE19: Station 1 20.15690, 30.78653 (1115 m at 158 deg); EP-7 20.17226, 30.78458; EP-6 20.15700, 30.78653; legs 1.258 and 1.272 km (Table 4); the lines estimated', basis: 'estimated',
  },
  {
    name: 'EVA-2: west past Camelot to Station 2 (Nansen, foot of the South Massif), back by Stations 3, 4 and 5, placing EP-1, EP-8 and EP-4',
    path: [[0, -10], [-600, -250], [-1500, -500], [-3500, -1500], ST2, ST3, ST4, EP(20.21618, 30.66821), [-2000, 200], ST5, EP(20.18854, 30.76202), EP(20.18904, 30.75813), [0, -10]],
    passes: 1, source: 'HAASE19 stations 2-5 and EP-1, -8, -4 (measured); legs LM-St2 8.224 km, 2-3 3.036, 3-4 2.209, 4-5 3.247, 5-LM 1.431 (Table 4); ' +
      'the outbound line and the waypoints estimated (the real paths are in the PDS Imaging annex, digitised by Haase et al.)', basis: 'estimated',
  },
  {
    name: 'EVA-3: north to Stations 6, 7 (North Massif), 8 (Sculptured Hills), 9 (Van Serg), back placing EP-5, EP-2 and EP-3, to the VIP site',
    path: [[0, 10], [300, 1500], ST6, ST7, ST8, ST9, EP(20.23139, 30.83285), [900, 600], EP(20.19150, 30.77820), EP(20.19175, 30.77500), [Math.round(LRV_PARK.x), Math.round(LRV_PARK.y)]],
    passes: 1, source: 'HAASE19 stations 6-9 and EP-5, -2, -3 (measured); legs 3.476, 0.535, 2.011, 2.082, 2.423 km; the lines between estimated', basis: 'estimated',
  },
];

export const A17: SiteDataDraft = {
  id: 'a17',
  mission: 'Apollo 17',
  lmName: 'Challenger',
  siteName: 'Taurus-Littrow',
  lm: { ...LM, source: 'LROC16 (Wagner et al. 2017): 20.1911, 30.7723, elevation -2626 m, +-3.5 m' },
  frames: {
    LROC16: { lat: LM.lat, lon: LM.lon, source: 'LROC 2016 coordinates (Wagner et al. 2017)' },
    HAASE19: { lat: H.lat, lon: H.lon, source: 'Haase et al. 2019 (Earth and Space Science 6): their LM, 20.19091, 30.77168' },
  },
  forwardBearing: FORWARD,
  forwardSource: 'ALSJ a17.alsepoff: "The Z-axis on the spacecraft is aft to fore, east to west ... The forward strut, plus-Z, is the west strut"; SEQ bay "in the southeast facing sector" (clsout3). Exact yaw not found: 270 taken',
  forwardBasis: 'estimated',
  tilt: {
    deg: 5.4, toward: 112,
    source: 'Cernan (ALSJ a17.postland 113:10:14): "about 2 degrees left (roll) and about 5 degrees pitchup" (nose up: leaning back east; left roll: towards the south); the engine bell "about 15 centimeters off the ground"',
    basis: 'measured',
  },
  keepOut: 2000,
  // Holds the LM, the flag, the ALSEP (193 m W) and the SEP site (131 m E) and the rover (140 m ESE): wider than Apollo 11's.
  disc: { x: -30, y: 0, r: 190 },
  objects: OBJECTS,
  craters: [
    {
      name: 'Poppie (highly subdued)', x: 20, y: -100, radius: 50, depth: 4, rim: 0.3,
      source: 'PP1080: "highly subdued P(o)ppy (100 m in diameter), 70 m south of the LM"; ALSJ postland: "Gene landed about 100 meters north and perhaps 20 meters west of the center of Poppie"; depth estimated', basis: 'derived',
    },
    {
      name: 'Rudolph', x: -200, y: 150, radius: 40, depth: 8, rim: 1,
      source: 'PP1080: "Rudolph (80 m in diameter), 70 m north of ALSEP"; ALSJ postland: "about 200 meters west and 150 meters north of the LM"; depth estimated', basis: 'derived',
    },
    {
      name: 'Flag crater (shallow, by the flag)', x: -5.4, y: 18.2, radius: 0.9, depth: 0.15, rim: 0.05,
      source: 'ALSJ alsepoff: the flag went in on "a shallow, six-foot-diameter crater with a soft rim"; centred on the flag (estimate)', basis: 'estimated',
    },
    {
      name: 'Camelot (Station 5 on its south-west rim)', x: -1110, y: 0, radius: 304, depth: 50, rim: 6,
      source: 'HAASE19: 608 m across (PP1080: "a low-rimmed 650-m crater"); ALSJ: "The near rim of Camelot is about 800 meters due west"; IAU 20.19, 30.73; depth and rim estimated', basis: 'derived',
    },
    {
      name: 'Horatio', ...ll(20.19, 30.71), radius: 190, depth: 35, rim: 4,
      source: 'IAU 20.19, 30.71 (+-300 m), 0.38 km; depth estimated', basis: 'derived',
    },
    {
      name: 'Steno-Apollo (Station 1 near it)', ...ll(20.15, 30.79), radius: 260, depth: 45, rim: 5,
      source: 'IAU 20.15, 30.79 (+-300 m; Sherlock is listed with the same centre), 0.52 km; Station 1 (HAASE19) at 1115 m, 158 deg; depth estimated', basis: 'derived',
    },
    {
      name: 'Van Serg (Station 9 on its south-east rim)', ...(() => { const p = out(315, 55, ST9[0], ST9[1]); return { x: Math.round(p.x), y: Math.round(p.y) }; })(), radius: 53, depth: 12, rim: 2,
      source: 'HAASE19: 106 m across, Station 9 parking 20.23141, 30.83264 on its south-east rim (centre placed 55 m north-west of it, estimate); depth estimated', basis: 'estimated',
    },
  ],
  walks: [
    { name: 'ladder to the flag', path: [[-4.6, 0], [-5, 8], [-5.4, 18.2]], stride: 0.75, passes: 3, source: 'Estimated from HAASE19 positions', basis: 'estimated' },
    { name: 'the ALSEP: central station to the instruments (geophone lines walked out in the T)', path: [[CS.x + 0.9, CS.y - 9.7], [CS.x + 50.4, CS.y - 2.1], [CS.x + 0.9, CS.y - 9.7], [CS.x - 48.4, CS.y - 18.8], [CS.x + 0.9, CS.y - 9.7], [CS.x + 5, CS.y - 37.6], [CS.x + 17.9, CS.y - 93.1]], stride: 0.8, passes: 2, source: 'HAASE19 geophone positions', basis: 'derived' },
    { name: 'heat flow holes (drilling)', path: [[HFE.x - 5.4, HFE.y], [HFE.x + 5.7, HFE.y]], stride: 0.7, passes: 4, source: 'PDS a17a_hfe', basis: 'derived' },
    { name: 'LM to the SEP transmitter and its antenna', path: [[3, 0], [60, 12], [SEP.x, SEP.y]], stride: 0.9, passes: 2, source: 'Estimated', basis: 'estimated' },
  ],
  trampled: [
    { name: 'foot of the ladder', x: -4.8, y: 0, r: 2.6, n: 200 },
    { name: 'the LRV unloading, south-east of the LM', x: 4, y: -6, r: 3, n: 120 },
    { name: 'at the flag', x: -5.4, y: 18.2, r: 1.6, n: 50 },
    { name: 'ALSEP central station', x: CS.x, y: CS.y, r: 5, n: 280 },
    { name: 'heat flow and the deep core', x: HFE.x, y: HFE.y, r: 5, n: 200 },
    { name: 'at the SEP transmitter', x: SEP.x, y: SEP.y, r: 2.5, n: 80 },
    { name: 'at the VIP site (the LRV)', x: LRV_PARK.x, y: LRV_PARK.y, r: 3, n: 90 },
  ],
  drives: DRIVES,
  landmarks: [
    { name: 'South Massif (Station 2 at its foot, Nansen)', x: ST2[0], y: ST2[1], relief: 2200, note: '"more than 2 km high" (PP1080); LROC: "relief of 2,200 meters"; Station 2 at 7.4 km, 248 deg, 179 m above the LM (HAASE19 -2447 m)', source: 'PP1080; LROC exhibit; HAASE19', basis: 'derived' },
    { name: 'North Massif (Stations 6 and 7 on its slope)', x: ST6[0], y: ST6[1], note: 'Station 6 (Tracy\'s Rock) 3.1 km at 015 deg; height not found', source: 'HAASE19', basis: 'derived' },
    { name: 'Sculptured Hills (Station 8 at their base)', x: ST8[0], y: ST8[1], note: '3,972 m north-east of the LM (HAASE19); height not found', source: 'HAASE19', basis: 'derived' },
    { name: 'Lee-Lincoln scarp', ...(() => { const p = out(270, 6200); return { x: Math.round(p.x), y: Math.round(p.y) }; })(), relief: 80, note: '"Locally as high as 80 m", north- and north-west-striking segments about 5 km long (PP1080); the target point "about six kilometers short of the scarp" (ALSJ); place by that, estimate', source: 'PP1080; ALSJ', basis: 'estimated' },
    { name: 'Shorty crater (Station 4; orange soil)', x: ST4[0], y: ST4[1], size: 112, note: 'Station 4 on its south rim, 4.26 km at 280 deg', source: 'HAASE19', basis: 'measured' },
    { name: 'Lara crater (Station 3; light mantle)', x: ST3[0], y: ST3[1], size: 620, note: 'Station 3, 5.9 km at 265 deg, on the light mantle (which runs about 6 km from the South Massif)', source: 'HAASE19; IAU', basis: 'derived' },
    { name: 'Victory crater (EP-1)', ...ll(20.22, 30.67), size: 510, note: 'about 3.0 km at 287 deg', source: 'IAU', basis: 'derived' },
    { name: 'Nansen-Apollo crater', ...ll(20.11, 30.53), size: 860, note: 'about 7.3 km at 250 deg', source: 'IAU', basis: 'derived' },
    ...([['EP-6', 20.15700, 30.78653, 1], ['EP-7', 20.17226, 30.78458, 1], ['EP-4', 20.18904, 30.75813, 2], ['EP-1', 20.21618, 30.66821, 2], ['EP-8', 20.18854, 30.76202, 2], ['EP-5', 20.23139, 30.83285, 3], ['EP-2', 20.19150, 30.77820, 3], ['EP-3', 20.19175, 30.77500, 3]] as const).map(([n, la, lo, eva]) => ({
      name: `Explosive package ${n} (EVA-${eva}; fired after lift-off)`, ...hz(la, lo),
      note: 'LSPE charge, 57-2,722 g, detonated by radio command after the crew left: a small blast mark, not hardware',
      source: `HAASE19 Table 14: ${la}, ${lo} (+-3 m)`, basis: 'measured' as const,
    })),
  ],
  terrain: [
    'A flat-floored valley about 7 km wide (PP1080: "the 7-km-wide valley floor") between the South Massif (2.2 km high, 7 km SW) and the North Massif (3 km N); Sculptured Hills to the NE, the Lee-Lincoln scarp (to 80 m) about 6 km W.',
    'Challenger stands 100 m north of the subdued Poppie crater, about 2 deg roll and 5 deg pitch up (Cernan); "If I had landed 30 meters back ... we\'d be pitched down 5 degrees" (clsout3): the ground round the LM tilts by several degrees within tens of metres.',
    'The valley floor is pocked with "many 20-cm to 2-m craters" and boulders to about 4 m near the ALSEP (PP1080); Geophone Rock 3 m tall.',
    'The game height map (about 3.8 km a pixel) reads -2586 m at the LM against LROC -2626 m (40 m high) and rises 680 m within 4.5 km north: the massif foot is already in it, and its slope bleeds into the valley floor at the 3.8 km scale. The floor near the LM should be flattened to the LROC elevation before the site is drawn.',
    'Camelot (608 m), Horatio, Steno and Van Serg are far smaller than a height-map pixel: they exist only if pressed in. Shorty (Station 4) and the light mantle lie 4-6 km west, beyond the 2 km zone.',
    'The landing autopilot\'s approach from the east crosses the North and South Massifs\' shoulders; Apollo 17 itself came down over the valley mouth from the east.',
  ],
  sources: [
    'LROC Coordinates of Lunar Anthropogenic Targets, 28 July 2016 (Wagner et al., Icarus 283, 2017, 92-103)',
    'Haase et al. 2019, Coordinates and Maps of the Apollo 17 Landing Site, Earth and Space Science 6, doi 10.1029/2018EA000408 (elib.dlr.de/131963/1/Haase_et_al-2019-Earth_and_Space_Science.pdf)',
    'Apollo Lunar Surface Journal, Apollo 17: apollojournals.org/alsj/a17/ (a17.postland, a17.alsepoff, a17.alsepdep, a17.trvlm1, a17.clsout3, deepcore)',
    'Wolfe et al. 1981, USGS Professional Paper 1080 (pubs.usgs.gov/pp/1080/report.pdf)',
    'PDS Apollo 17 instrument documents a17a_hfe, a17a_leam, a17a_lsg (pds-geosciences.wustl.edu)',
    'IAU Gazetteer of Planetary Nomenclature (crater centres and diameters, via the Wikipedia Taurus-Littrow table)',
  ],
};
