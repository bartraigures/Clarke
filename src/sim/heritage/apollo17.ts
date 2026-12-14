// The Apollo 17 site, Taurus-Littrow, as it is now: the descent stage of the
// lunar module Challenger (landed 11 December 1972) on the valley floor 100 m
// north of Poppie crater; the ALSEP 195 m west (the gravimeter, the dust and
// atmosphere experiments, the heat flow probes, the seismic profiling
// geophones in their T); the surface electrical properties transmitter 130 m
// east with its four 35 m wire arms; the Lunar Roving Vehicle parked beside it
// for the lift-off television, the bright blue traverse gravimeter thrown
// behind it; the flag; the rover's ruts and the boot prints.
//
// SOURCES (offsets: m east, north of the LM's centre)
//   LROC16   LROC "Coordinates of lunar anthropogenic targets" (28 July 2016),
//            Wagner et al., Icarus 283 (2017) 92-103: LM 20.1911 N 30.7723 E
//            -2626 m (+-3.5 m), ALSEP 20.1923 30.7655 -2622 m, LRV 20.1896
//            30.7769 -2628 m, SEP 20.1920 30.7768 -2627 m.
//   HAASE19  Haase, Wählisch, Gläser, Oberst, Robinson, "Coordinates and Maps
//            of the Apollo 17 Landing Site", Earth and Space Science 6 (2019),
//            doi 10.1029/2018EA000408: every ALSEP instrument, the geophones,
//            the flag, the LRV, the SEP, the station parkings and the charges,
//            better than +-1 m. Their frame sits about 18 m from LROC's (their
//            LM 20.19091 N 30.77168 E), so offsets are taken from their own LM
//            (central station 192.4 W 35.8 N; LROC's 193.5 W 36.4 N).
//   ALSJ     Apollo Lunar Surface Journal, apollojournals.org/alsj/a17/.
//   PP1080   USGS Professional Paper 1080 (Wolfe et al. 1981).
//   PDS      a17a_hfe, a17a_leam, a17a_lsg (pds-geosciences.wustl.edu).
// THE GROUND
//   The game's height map reads 40 m high at the LM (-2586 m against -2626)
//   and slopes up towards the North Massif's foot (680 m within 4.5 km): the
//   valley floor within 300 m is laid to the measured elevations (ALSEP
//   -2622, LRV -2628, SEP -2627 m).
// ESTIMATED
//   The LM's yaw (west), the LRV's heading, the TGE, the arms' wire (laid as
//   cables), the instruments' facings but where quoted, crater depths, the
//   lines of the traverses between the measured stops.
import { LM, LM_CONTACTS, LRV_CONTACTS, LRV_RUTS, MOON_R, box4, offsetOf, out, tri3 } from './geom';
import type { CableData, SiteData, SiteObjectData } from './types';

const ANCHOR = { lat: 20.1911, lon: 30.7723, elevation: -2626 };
const R = MOON_R + ANCHOR.elevation;
const LROC = 'LROC 2016 coordinates (Wagner et al. 2017)';
const HAASE = 'Haase et al. 2019 (Earth and Space Science 6)';
/** Haase et al.'s LM: offsets of anything in their tables are taken from it. */
const H = { lat: 20.19091, lon: 30.77168 };
const hz = (lat: number, lon: number) => {
  const p = offsetOf(H.lat, H.lon, lat, lon, R);
  return { x: +p.x.toFixed(2), y: +p.y.toFixed(2) };
};
const ll = (lat: number, lon: number) => {
  const p = offsetOf(ANCHOR.lat, ANCHOR.lon, lat, lon, R);
  return { x: Math.round(p.x), y: Math.round(p.y) };
};
const st = (lat: number, lon: number): [number, number] => {
  const p = hz(lat, lon);
  return [Math.round(p.x), Math.round(p.y)];
};

const CS = hz(20.19209, 30.76492);
const LRV = hz(20.18948, 30.77634);
const SEP = hz(20.19179, 30.7762);
const HFE = hz(20.1924, 30.76497);
const FLAG = hz(20.19151, 30.77149);
const GM = hz(20.19177, 30.76495);
const G = [hz(20.19202, 30.76669), hz(20.19147, 30.76322), hz(20.19085, 30.7651), hz(20.18902, 30.76555)];
const ARMS = ([['east', 90, 1], ['west', 270, 2], ['north', 0, 4], ['south', 180, 3]] as const).map(([dir, b, reel]) => {
  const p = out(b, 35, SEP.x, SEP.y);
  return { dir, b, reel, x: +p.x.toFixed(2), y: +p.y.toFixed(2) };
});
const H19 = (lat: number, lon: number, what = '') => `${HAASE}: ${lat} N, ${lon} E${what}`;

const objects: SiteObjectData[] = [
  {
    id: 'challenger', name: "Challenger's descent stage", kind: 'descent-stage', x: 0, y: 0, heading: 270,
    contacts: LM_CONTACTS, sink: LM.padSink, obstacle: 12, maxTilt: 7,
    source: `${LROC}: 20.1911 N, 30.7723 E, -2626 m, +-3.5 m; +Z west (ALSJ a17.alsepoff: "The forward strut, plus-Z, is the west strut"), exact yaw not recorded; ` +
      'Cernan: "about 2 degrees left (roll) and about 5 degrees pitchup"; the plaque on the ladder strut',
  },
  {
    id: 'rover17', name: 'Lunar Roving Vehicle, parked for the lift-off television', kind: 'lrv', ...LRV, heading: 255, contacts: LRV_CONTACTS,
    source: `${H19(20.18948, 30.77634, ' (139.5 m at 108 deg; LROC within 2 m)')}; heading estimated from ALSJ a17.clsout3: "pointed a little bit south of west ... in the general direction of the LM"`,
    estimated: true,
  },
  {
    id: 'tge', name: 'Traverse gravimeter, thrown away (bright blue)', kind: 'tge', x: +(LRV.x - 12).toFixed(2), y: +(LRV.y - 10).toFixed(2), heading: 40,
    contacts: box4(0.25, 0.15), lying: true, small: true,
    source: 'ALSJ a17.clsout3: "Gene throws the gravimeter toward the southwest ... It lands out of sight, behind the Rover" (AS17-145-22197); place estimated', estimated: true,
  },
  {
    id: 'flag17', name: 'The flag (standing; the ascent exhaust turned it to point north)', kind: 'flag-standing', ...FLAG, heading: 0, contacts: [[0, 0]],
    source: `${H19(20.19151, 30.77149, ' (19 m at 343 deg)')}; ALSJ a17.alsepoff: "the flag is pointing north"`,
  },
  {
    id: 'sep17', name: 'Surface Electrical Properties transmitter', kind: 'sep-transmitter', ...SEP, heading: 0, contacts: box4(0.2, 0.2),
    source: `${H19(20.19179, 30.7762, ' (131 m at 078; LROC within 2 m)')}`,
  },
  ...ARMS.map((a): SiteObjectData => ({
    id: `sep17-${a.dir}`, name: `End of the SEP antenna's ${a.dir} arm (reel ${a.reel})`, kind: 'sep-reel', x: a.x, y: a.y, heading: a.b, contacts: [[-0.1, 0], [0.1, 0]], lying: true, small: true,
    source: 'ALSJ a17.trvlm1: "the four 35-meter-long arms of the SEP transmitter antenna" along "N-S and E-W tracks"; reels 1 east, 2 west, 3 south, 4 north',
  })),
  {
    id: 'alsep17', name: 'ALSEP central station (Apollo 17)', kind: 'alsep-central', ...CS, heading: 270, contacts: box4(0.35, 0.3),
    source: `${H19(20.19209, 30.76492)} (LROC: 20.1923, 30.7655, -2622 m; the same offset within 1 m); facing estimated`,
  },
  {
    id: 'rtg17', name: 'SNAP-27 radioisotope generator', kind: 'rtg', ...hz(20.19214, 30.76503), heading: 0, contacts: box4(0.2, 0.2), source: H19(20.19214, 30.76503),
  },
  {
    id: 'hfe17', name: 'Heat Flow Experiment electronics box', kind: 'hfe', ...HFE, heading: 90, contacts: box4(0.2, 0.12),
    source: `${H19(20.1924, 30.76497)} (PDS a17a_hfe: "12.3 meters north" of the central station)`,
  },
  {
    id: 'hfe17-probe-1', name: 'Heat flow probe 1 (hole 2.5 m deep)', kind: 'hfe-probe', x: +(HFE.x + 5.7).toFixed(2), y: HFE.y, heading: 90, contacts: [[0, 0]], small: true,
    source: 'PDS a17a_hfe: "the hole for probe 1 drilled 5.7 meters east of the box"',
  },
  {
    id: 'hfe17-probe-2', name: 'Heat flow probe 2 (hole 2.5 m deep)', kind: 'hfe-probe', x: +(HFE.x - 5.4).toFixed(2), y: HFE.y, heading: 270, contacts: [[0, 0]], small: true,
    source: 'PDS a17a_hfe: "the probe 2 hole drilled 5.4 meters west of the box"',
  },
  {
    id: 'lace', name: 'Lunar Atmospheric Composition Experiment', kind: 'lace', ...hz(20.19226, 30.76536), heading: 270, contacts: box4(0.16, 0.14),
    source: `${H19(20.19226, 30.76536)}; Schmitt: "the arrow ... is east/west, pointing west"`,
  },
  {
    id: 'leam', name: 'Lunar Ejecta and Meteorites experiment', kind: 'leam', ...hz(20.19191, 30.76515), heading: 65, contacts: box4(0.14, 0.12),
    source: `${H19(20.19191, 30.76515)}; PDS a17a_leam: "The East sensor pointed 25 degrees north of east"`,
  },
  {
    id: 'lsg', name: 'Lunar Surface Gravimeter (its sunshade to the south)', kind: 'lsg', ...hz(20.19221, 30.76463), heading: 180, contacts: tri3(0.2),
    source: `${H19(20.19221, 30.76463)}; ALSJ: "the sunshade will be facing south"`,
  },
  {
    id: 'lsp17', name: 'Seismic profiling item (listed as "LSP" by Haase et al.)', kind: 'geophone-module', ...hz(20.19236, 30.76464), heading: 0, contacts: box4(0.13, 0.1), small: true,
    source: H19(20.19236, 30.76464),
  },
  {
    id: 'geophone17-module', name: 'Seismic profiling geophone module', kind: 'geophone-module', ...GM, heading: 0, contacts: box4(0.13, 0.1), small: true,
    source: `${H19(20.19177, 30.76495)}: "deployed 9.8 m south of the ALSEP central station"`,
  },
  ...G.map((g, i): SiteObjectData => ({
    id: `geophone17-${i + 1}`, name: `Geophone ${i + 1} and its orange flag`, kind: 'geophone-flag', ...g, heading: 0, contacts: [[0, 0]], small: true,
    source: `${HAASE} Table 3 (T-shaped array; ALSJ 119:26:27 the orange geophone flags)`,
  })),
];

// The SEP antenna: a wire from the transmitter to each reel, laid along the rover's ruts.
const cables: CableData[] = [
  ...ARMS.map((a): CableData => ({ name: `SEP antenna, ${a.dir} arm`, from: { object: 'sep17', own: [0, 0, 0.15] }, to: { object: `sep17-${a.dir}`, back: 0 }, meander: 0.25, loop: false })),
  ...G.map((_, i): CableData => ({ name: `geophone ${i + 1} cable`, from: { object: 'geophone17-module', own: [0, 0, 0.05] }, to: { object: `geophone17-${i + 1}`, back: 0 }, meander: 0.4, loop: false })),
];

// ---- Rover traverses: the stops measured (HAASE19 Tables 5-14), the lines between estimated.
const ST1 = st(20.1569, 30.78653), ST2 = st(20.09916, 30.53033), ST3 = st(20.17402, 30.56556), ST4 = st(20.21532, 30.62427), ST5 = st(20.18572, 30.72611);
const ST6 = st(20.28993, 30.79997), ST7 = st(20.29104, 30.81714), ST8 = st(20.27663, 30.87753), ST9 = st(20.23141, 30.83264);
const SEPX = Math.round(SEP.x), SEPY = Math.round(SEP.y);
const LRVX = Math.round(LRV.x), LRVY = Math.round(LRV.y);
const SEP_TRACKS: [number, number][] = [[SEPX - 35, SEPY], [SEPX + 70, SEPY], [SEPX + 20, SEPY - 87], [SEPX + 20, SEPY + 113]];
const EVA1: [number, number][] = [[0, -10], st(20.17226, 30.78458), st(20.157, 30.78653), ST1, [300, -600], [CS.x + 10, CS.y], [0, 10]];
const EVA2: [number, number][] = [[0, -10], [-600, -250], [-1500, -500], [-3500, -1500], ST2, ST3, ST4, st(20.21618, 30.66821), [-2000, 200], ST5, st(20.18854, 30.76202), st(20.18904, 30.75813), [0, -10]];
const EVA3: [number, number][] = [[0, 10], [300, 1500], ST6, ST7, ST8, ST9, st(20.23139, 30.83285), [900, 600], st(20.1915, 30.7782), st(20.19175, 30.775), [LRVX + 8, LRVY + 4], [LRVX, LRVY]];

export const APOLLO17: SiteData = {
  id: 'apollo17',
  name: 'Taurus-Littrow',
  mission: 'Apollo 17',
  centreName: "Challenger's descent stage",
  body: 'moon',
  anchor: { ...ANCHOR, source: `${LROC}: 20.1911 N, 30.7723 E, -2626 m, +-3.5 m` },
  forwardBearing: 270,
  forwardSource: 'ALSJ a17.alsepoff: "The Z-axis on the spacecraft is aft to fore, east to west"; SEQ bay "in the southeast facing sector"; exact yaw not recorded (taken as due west)',
  keepOut: 2000,
  discs: [
    { name: 'Challenger', x: 0, y: 5, radius: 40 },
    { name: 'the Apollo 17 ALSEP', x: -192, y: 30, radius: 60 },
    { name: 'the SEP site and the rover', x: 130, y: -8, radius: 60 },
  ],
  objects,
  craters: [
    { name: 'Poppie (highly subdued)', x: 20, y: -100, radius: 50, depth: 4, rim: 0.3, source: 'PP1080: "highly subdued P(o)ppy (100 m in diameter), 70 m south of the LM"; ALSJ: "about 100 meters north and perhaps 20 meters west of the center of Poppie"; depth estimated' },
    { name: 'Rudolph', x: -200, y: 150, radius: 40, depth: 8, rim: 1, source: 'PP1080: "Rudolph (80 m in diameter), 70 m north of ALSEP"; ALSJ: "about 200 meters west and 150 meters north of the LM"; depth estimated' },
    { name: "the flag's shallow crater", ...FLAG, radius: 0.9, depth: 0.06, rim: 0.02, source: 'ALSJ a17.alsepoff: "a shallow, six-foot-diameter crater with a soft rim"; place estimated' },
    { name: 'Camelot (Station 5 on its south-west rim)', x: -1110, y: 0, radius: 304, depth: 50, rim: 6, source: 'Haase et al.: 608 m across; ALSJ: "The near rim of Camelot is about 800 meters due west"; depth estimated' },
    { name: 'Horatio', ...ll(20.19, 30.71), radius: 190, depth: 35, rim: 4, source: 'IAU Gazetteer 20.19 N, 30.71 E (+-300 m), 380 m; depth estimated' },
    { name: 'Steno-Apollo (Station 1 beside it)', ...ll(20.15, 30.79), radius: 260, depth: 45, rim: 5, source: 'IAU Gazetteer 20.15 N, 30.79 E (+-300 m), 520 m; depth estimated' },
    { name: 'Van Serg (Station 9 on its south-east rim)', x: ST9[0] - 39, y: ST9[1] + 39, radius: 53, depth: 12, rim: 2, source: 'Haase et al.: 106 m across, Station 9 on its south-east rim; centre and depth estimated' },
  ],
  level: {
    radius: 300, fade: 400,
    points: [
      { ...CS, elevation: -2622, source: `${LROC}: ALSEP -2622 m` },
      { ...LRV, elevation: -2628, source: `${LROC}: LRV -2628 m` },
      { ...SEP, elevation: -2627, source: `${LROC}: SEP -2627 m` },
    ],
  },
  walks: [
    { name: 'ladder to the flag', path: [[-4.6, 0], [-5, 8], [FLAG.x, FLAG.y - 0.5]], stride: 0.75, passes: 3 },
    { name: 'the geophone lines walked out in the T', path: [[G[0].x, G[0].y], [GM.x, GM.y], [G[1].x, G[1].y]], stride: 0.8, passes: 2 },
    { name: 'the geophone line south', path: [[GM.x, GM.y], [G[2].x, G[2].y], [G[3].x, G[3].y]], stride: 0.8, passes: 2 },
    { name: 'the heat flow holes (drilling)', path: [[HFE.x - 5.4, HFE.y], [HFE.x + 5.7, HFE.y]], stride: 0.7, passes: 4 },
    { name: 'round the central station to the LSG, LACE and LEAM', path: [[CS.x - 8, CS.y + 3.6], [CS.x, CS.y - 1], [CS.x + 12, CS.y + 4.5], [CS.x + 6, CS.y - 5]], stride: 0.75, passes: 2 },
    { name: 'round the descent stage (inspection)', path: [[-5.2, -1.5], [-3.5, -4.5], [0, -5.6], [3.6, -4.2], [5.4, 0], [3.8, 4.2], [0, 5.6], [-3.6, 4.0], [-5.2, 1.0]], stride: 0.7, passes: 2 },
  ],
  trampled: [
    { name: 'foot of the ladder', x: -4.8, y: 0, r: 2.4, n: 170 },
    { name: 'the rover unloaded, south-east of the LM', x: 4, y: -6, r: 2.6, n: 120 },
    { name: 'at the flag', ...FLAG, r: 1.5, n: 45 },
    { name: 'at the central station', x: CS.x, y: CS.y - 1.2, r: 3, n: 180 },
    { name: 'heat flow and the deep core', x: HFE.x, y: HFE.y - 1, r: 3, n: 140 },
    { name: 'at the SEP transmitter', x: SEP.x - 0.8, y: SEP.y - 0.8, r: 2.2, n: 80 },
    { name: 'at the rover, the last stop', x: LRV.x, y: LRV.y, r: 3, n: 100 },
  ],
  trails: [
    { name: 'the SEP site tracks (a cross of ruts for the antenna)', path: SEP_TRACKS, width: 1.3, albedo: 0.88, ruts: LRV_RUTS, source: 'ALSJ a17.trvlm1 (the planned pattern); estimated' },
    { name: 'EVA-1 rover tracks to Station 1 and back', path: EVA1, width: 1.3, albedo: 0.88, ruts: LRV_RUTS, source: 'Haase et al. (stops); lines estimated' },
    { name: 'EVA-2 rover tracks to the South Massif and back', path: EVA2, width: 1.3, albedo: 0.88, ruts: LRV_RUTS, source: 'Haase et al. (stops); lines estimated' },
    { name: 'EVA-3 rover tracks to the North Massif and back to the last parking', path: EVA3, width: 1.3, albedo: 0.88, ruts: LRV_RUTS, source: 'Haase et al. (stops); lines estimated' },
  ],
  cables,
  printClear: [
    { ...CS, r: 0.6 },
    { ...SEP, r: 0.6 },
    { ...LRV, r: 1.8 },
  ],
  printSeed: 0xa17,
  views: {
    challenger: { eye: [-12, -9, 1.7], look: [0, 0, 1.8], what: "Challenger's descent stage from the south-west" },
    'rover17-vip': { eye: [LRV.x + 6, LRV.y - 4, 1.7], look: [LRV.x, LRV.y, 0.8], what: 'the rover at its last parking, the SEP transmitter beyond' },
    alsep17: { eye: [CS.x + 14, CS.y - 8, 2.2], look: [CS.x - 4, CS.y + 3, 0.3], what: 'the Apollo 17 ALSEP from the south-east' },
    sep17: { eye: [SEP.x - 10, SEP.y - 10, 2], look: [SEP.x, SEP.y, 0.2], what: 'the SEP transmitter and its wire arms' },
  },
  sources: [
    'LROC "Coordinates of lunar anthropogenic targets" (28 July 2016); Wagner et al., Icarus 283 (2017) 92-103',
    'Haase et al., "Coordinates and Maps of the Apollo 17 Landing Site", Earth and Space Science 6 (2019), doi 10.1029/2018EA000408',
    'Apollo Lunar Surface Journal, Apollo 17 (a17.postland, a17.alsepoff, a17.alsepdep, a17.trvlm1, a17.clsout3)',
    'Wolfe et al. 1981, USGS Professional Paper 1080; PDS a17a_hfe, a17a_leam, a17a_lsg',
    'IAU Gazetteer of Planetary Nomenclature (Horatio, Steno-Apollo)',
  ],
};
