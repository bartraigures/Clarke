// The Apollo 16 site, Descartes, as it is now: the descent stage of the
// lunar module Orion (landed 21 April 1972) on the western wall of a subdued
// 180 m crater on the Cayley plains; the Lunar Roving Vehicle parked 80 m
// east for the lift-off television; the far-ultraviolet camera in the LM's
// shadow; the ALSEP 105 m south-west (the heat flow cable torn out, the
// geophone line running west-north-west, the mortar package); the flag; the
// rover's ruts and the boot prints.
//
// SOURCES (offsets: m east, north of the LM's centre)
//   LROC16   LROC "Coordinates of lunar anthropogenic targets" (28 July 2016),
//            Wagner et al., Icarus 283 (2017) 92-103: LM 8.9734 S 15.5011 E
//            +8 m (+-3.0 m), ALSEP and PSE 8.9759 S 15.4986 E +12 m, LRV
//            8.9729 S 15.5037 E +10 m.
//   McInall  ALSJ "A16 ALSEP deployment planimetric map" on LROC M175179080LR
//            (Jan 2017), 20 m grid: positions relative to the central station
//            read off it, +-2-3 m (the map is some 5% small against LROC).
//   LSP      Lunar Surface Procedures, the planned ALSEP layout (Fig 3.4-3).
//   PP1048   USGS Professional Paper 1048, chapter D1 (Schaber): the craters,
//            the setting, the stations.
//   ALSJ     Apollo Lunar Surface Journal, apollojournals.org/alsj/a16/.
//   IAU      IAU Gazetteer crater centres (two decimals, +-150 m).
// THE GROUND
//   The game's height map reads some 30 m high here (+37 m against LROC's +8);
//   within 250 m the ground is laid to LROC's elevations (LM 8, ALSEP 12, LRV
//   10 m). The LM's crater is pressed in so that Orion stands pitched up some
//   3 deg (Young: "almost zero roll ... 3 degrees - pitchup") and the rover on
//   a slope down towards the LM.
// ESTIMATED
//   Everything of the ALSEP but the central station (McInall map), the flag,
//   the far UV camera and its battery, the SWC staff, the discards, every
//   crater's depth and the LM crater's centre, EVA-2's line.
import { LM, LM_CONTACTS, LRV_CONTACTS, LRV_RUTS, MOON_R, box4, navPoints, offsetOf, out, tri3 } from './geom';
import type { SiteData, SiteObjectData } from './types';

const ANCHOR = { lat: -8.9734, lon: 15.5011, elevation: 8 };
const R = MOON_R + ANCHOR.elevation;
const LROC = 'LROC 2016 coordinates (Wagner et al. 2017)';
const MAP = 'McInall LROC-based ALSEP map (ALSJ, 2017), +-2-3 m';
const ll = (lat: number, lon: number) => {
  const p = offsetOf(ANCHOR.lat, ANCHOR.lon, lat, lon, R);
  return { x: +p.x.toFixed(2), y: +p.y.toFixed(2) };
};
const pt = (b: number, r: number, from = { x: 0, y: 0 }) => {
  const p = out(b, r, from.x, from.y);
  return { x: +p.x.toFixed(2), y: +p.y.toFixed(2) };
};

/** The LM's +Z: azimuth about 264 (ALSJ images16). */
const FORWARD = 264;
const CS = ll(-8.9759, 15.4986);
const nearCS = (dx: number, dy: number) => ({ x: +(CS.x + dx).toFixed(2), y: +(CS.y + dy).toFixed(2) });
const LRV = ll(-8.9729, 15.5037);
const FLAG = pt(330, 16);
const UVC = { x: -4, y: -7 };
const G = [nearCS(-3, 7), nearCS(-44, 20), nearCS(-87, 35)];

const objects: SiteObjectData[] = [
  {
    id: 'orion', name: "Orion's descent stage", kind: 'descent-stage', x: 0, y: 0, heading: FORWARD,
    contacts: LM_CONTACTS, sink: LM.padSink, obstacle: 12, maxTilt: 7,
    source: `${LROC}: 8.9734 S, 15.5011 E, +8 m, +-3.0 m; facing "an azimuth of about 264 (six degrees south of west)" (ALSJ images16, from the Sun's azimuth in a pan)`,
  },
  {
    id: 'rover16', name: 'Lunar Roving Vehicle, parked for the lift-off television', kind: 'lrv', ...LRV, heading: 165, contacts: LRV_CONTACTS, maxTilt: 10,
    source: `${LROC}: LRV 8.9729 S, 15.5037 E (PP1048: "approximately 80 m east of the LM"); heading 165 (ALSJ a16.vip: "Heading is 165"); ` +
      'Young: "parked on a slope of ... 5 or 6 or 7 degrees ... toward the lunar module"',
  },
  {
    id: 'flag16', name: 'The flag (still standing: LROC sees its shadow)', kind: 'flag-standing', ...FLAG, heading: 90, contacts: [[0, 0]],
    source: 'McInall map: about 16 m at 330 deg (PP1048 Fig 1 draws it 8 m W 3 m S instead); ALSJ: "next to a rock about 1/3 of a meter across"', estimated: true,
  },
  {
    id: 'swc16', name: 'Solar wind composition staff (the foil went home)', kind: 'swc-staff', x: -14, y: 9, heading: 90, contacts: [[0, 0]], small: true,
    source: 'PP1048 Fig 1: about 15 m W 6 m N of the LM; that the staff stayed is assumed; place estimated', estimated: true,
  },
  {
    id: 'uvc', name: 'Far Ultraviolet Camera/Spectrograph (gold-plated), set in the LM\'s shadow', kind: 'uvc', ...UVC, heading: 300, contacts: tri3(0.4),
    source: 'Checklist: "15 feet from the LM in the spacecraft shadow" (ALSJ a16.lrvload); Young: "by the strut"; McInall map about 9 m at 210 deg; in "a small, subdued crater with about a 3- to 4-degree slope"; pointing estimated',
    estimated: true,
  },
  {
    id: 'uvc-battery', name: 'Far UV camera battery, set out in the sun', kind: 'battery', x: -1.5, y: -9.5, heading: 90, contacts: box4(0.18, 0.13), small: true,
    source: 'ALSJ a16.lrvload: set out in the sunlight beside the camera; place estimated', estimated: true,
  },
  {
    id: 'alsep16', name: 'ALSEP central station (Apollo 16)', kind: 'alsep-central', ...CS, heading: 225, contacts: box4(0.35, 0.3),
    source: `${LROC}: ALSEP 8.9759 S, 15.4986 E, +12 m (PP1048: "about 3.5 m higher" than the LM); ALSJ: "about the 10:30 position (45 degrees south of west)"`,
  },
  {
    id: 'pse16', name: 'Passive Seismic Experiment (Apollo 16)', kind: 'pse', ...nearCS(3, 0), heading: 90, contacts: box4(0.2, 0.2),
    source: `${MAP}: about 3 m E of the central station (LSP: 10 ft E); LROC does not separate it`, estimated: true,
  },
  {
    id: 'rtg16', name: 'SNAP-27 radioisotope generator', kind: 'rtg', ...nearCS(-2.5, 0), heading: 0, contacts: box4(0.2, 0.2),
    source: `${MAP}: about 2 m W (LSP: 13 ft W)`, estimated: true,
  },
  {
    id: 'lsm16', name: 'Lunar Surface Magnetometer', kind: 'lsm', ...nearCS(-14, -2), heading: 0, contacts: tri3(0.5),
    source: `${MAP}: about 14 m W 2 m S; Mission Control: "almost due west of the RTG" (ALSJ a16.heatflow)`, estimated: true,
  },
  {
    id: 'hfe16', name: 'Heat Flow Experiment electronics box (its cable torn from the central station)', kind: 'hfe', ...nearCS(0, -6), heading: 90, contacts: box4(0.2, 0.12),
    source: `${MAP}: about 6 m S (LSP: "30 feet south"); Young: "It's broke right at the connector" (ALSJ a16.heatflow)`, estimated: true,
  },
  {
    id: 'hfe16-probe-1', name: 'Heat flow probe 1 (emplaced; probe 2 never went in)', kind: 'hfe-probe', ...nearCS(-5.5, -6), heading: 270, contacts: [[0, 0]], small: true,
    source: 'LSP: 18 ft W of the box; "all the way in to the red mark" (ALSJ a16.heatflow); place estimated', estimated: true,
  },
  {
    id: 'mortar16', name: 'Mortar package of the Active Seismic Experiment (three of its four grenades fired, 23 May 1972)', kind: 'mortar', ...nearCS(7, 10), heading: 330, contacts: box4(0.25, 0.2),
    source: `${MAP}: about 7 m E 10 m N (LSP: 58 ft NE); aim "about 330" (Young); on three legs, "not quite level"`, estimated: true,
  },
  ...G.map((g, i): SiteObjectData => ({
    id: `geophone16-${i + 1}`, name: `Geophone ${i + 1} and its marker flag`, kind: 'geophone-flag', ...g, heading: 287, contacts: [[0, 0]], small: true,
    source: `ALSJ a16.thumper: the line "on a heading of 287 degrees", geophones 150 ft apart; ${MAP}`, estimated: true,
  })),
  {
    id: 'thumper16', name: 'The thumper, thrown down after its 19 shots', kind: 'tool', ...nearCS(-3, 13), heading: 40, contacts: [[-0.5, 0], [0, 0], [0.5, 0]], lying: true, small: true,
    source: `${MAP}: about 3 m W 13 m N of the central station`, estimated: true,
  },
  {
    id: 'subpallet16', name: 'ALSEP subpallet, discarded', kind: 'subpallet', ...nearCS(-6, 18), heading: 200, contacts: box4(0.35, 0.3), small: true,
    source: `${MAP}: discards "within about 25 m north and west of the central station"; place estimated`, estimated: true,
  },
  {
    id: 'drill16', name: 'The lunar surface drill, left by the deep core hole', kind: 'tool', ...nearCS(-5, -9), heading: 10, contacts: [[-0.5, 0], [0, 0], [0.5, 0]], lying: true, small: true,
    source: `${MAP}: the drill and core stem rack near the deep core (about 3 m W 9 m S of the central station); place estimated`, estimated: true,
  },
  {
    id: 'pse16-cover', name: 'The seismometer\'s thermal cover, discarded', kind: 'scrap', ...nearCS(44, -8), heading: 120, contacts: box4(0.15, 0.1), lying: true, small: true,
    source: `${MAP}: about 44 m E 8 m S of the central station`, estimated: true,
  },
];

// ---- Rover traverses (LRV navigation readouts, ALSJ: bearing TO the LM, km).
const [ST1] = navPoints([[87, 1.4]]);
const [ST2] = navPoints([[87, 0.8]]);
const EVA1_OUT: [number, number][] = [[0, -12], ...navPoints([[33, 0.1], [43, 0.2], [72, 0.3], [89, 0.4], [91, 0.5], [89, 0.7], [89, 1.0], [87, 1.1], [86, 1.2]]), ST1];
const EVA1_BACK: [number, number][] = [ST1, [-1150, -40], ST2, [-500, -60], [-200, -70], [CS.x + 10, CS.y - 28], [-30, -30], [0, 10]];
const EVA2: [number, number][] = [[0, 10], [10, -12], [40, -400], ...navPoints([[0, 1.5], [355, 3.0], [354, 4.1], [353, 3.5], [357, 3.1], [11, 2.9], [7, 2.6], [5, 1.5]]), [60, -200], [8, -12], [0, 10]];
const EVA3: [number, number][] = [[0, 10], ...navPoints([[162, 0.1], [180, 0.3], [188, 0.4], [195, 0.6], [195, 0.9], [189, 1.2], [195, 1.4], [193, 1.7], [195, 1.9], [195, 2.2], [192, 2.6], [191, 3.1], [190, 3.4], [186, 3.7], [183, 3.9], [181, 4.0], [180, 4.1], [179, 4.4], [179, 4.5], [184, 3.8], [190, 2.6], [193, 1.4], [190, 0.5]]), [LRV.x - 6, LRV.y + 12], [LRV.x, LRV.y]];

const IAU = (s: string) => `IAU Gazetteer: ${s} (+-150 m); depth estimated`;
const buster = { x: ST2[0], y: ST2[1] + 45 };

export const APOLLO16: SiteData = {
  id: 'apollo16',
  name: 'Descartes',
  mission: 'Apollo 16',
  centreName: "Orion's descent stage",
  body: 'moon',
  anchor: { ...ANCHOR, source: `${LROC}: 8.9734 S, 15.5011 E, +8 m, +-3.0 m` },
  forwardBearing: FORWARD,
  forwardSource: 'ALSJ images16: "the LM is facing an azimuth of about 264 (six degrees south of west)" (from the Sun\'s azimuth in Duke\'s pan)',
  keepOut: 2000,
  discs: [
    { name: 'Orion', x: -3, y: 0, radius: 40 },
    { name: 'the Apollo 16 ALSEP', x: CS.x - 5, y: CS.y + 3, radius: 45 },
    { name: 'the rover', x: LRV.x - 6, y: LRV.y + 2, radius: 30 },
  ],
  objects,
  craters: [
    { name: 'the LM crater (subdued; Orion on its western wall)', x: 40, y: 0, radius: 90, depth: 6, rim: 0.8, source: 'PP1048 p.27: "The LM landed on the western wall of a very subdued crater, approximately 180 m in diameter"; centre and depth estimated (Young\'s 3 deg pitch-up)' },
    { name: 'fresh crater east of the LM', x: 25, y: 2, radius: 15, depth: 3, rim: 0.4, source: 'PP1048 Fig 3: "relatively fresh 30-m-diameter crater 10 m east of the LM"; depth estimated' },
    { name: 'Flag crater', ...ll(-8.97, 15.45), radius: 145, depth: 40, rim: 4, source: 'PP1048: "290 m in diameter ... and 40 m deep"; centre IAU -8.97, 15.45 (+-150 m)' },
    { name: 'Plum (Station 1, on the rim of Flag)', x: ST1[0], y: ST1[1] + 20, radius: 15, depth: 5, rim: 0.8, source: 'PP1048: "Plum crater, 30 m across and 5 m deep, is on the rim of Flag crater"; beside Station 1 (estimate)' },
    { name: 'Spook', ...ll(-8.98, 15.48), radius: 185, depth: 25, rim: 2, source: IAU('-8.98, 15.48, 370 m (PP1048)') },
    { name: 'Buster (Station 2 on its south rim)', ...buster, radius: 45, depth: 12, rim: 1.5, source: 'PP1048: "Buster crater (90 m diameter)", Station 2 "approximately 850 m west of the LM" on its south rim; depth estimated' },
    { name: 'Halfway', x: buster.x - 155, y: buster.y, radius: 50, depth: 12, rim: 1.2, source: 'PP1048: "Halfway crater, 155 m west of Buster", about 100 m across; depth estimated' },
  ],
  level: {
    radius: 250, fade: 400,
    points: [
      { ...CS, elevation: 12, source: `${LROC}: ALSEP +12 m` },
      { ...LRV, elevation: 10, source: `${LROC}: LRV +10 m` },
    ],
  },
  walks: [
    { name: 'ladder to the flag and the SWC', path: [[-4.6, -0.5], [-7, 6], [FLAG.x + 0.4, FLAG.y - 0.4], [-13.6, 8.8]], stride: 0.75, passes: 3 },
    { name: 'ladder to the far UV camera', path: [[-4.6, -0.8], [-4.6, -4], [UVC.x + 0.5, UVC.y + 0.6]], stride: 0.7, passes: 4 },
    { name: 'LM towards the ALSEP (carrying the packages on the barbell)', path: [[-3, -3], [-20, -20], [-35, -35]], stride: 0.9, passes: 2 },
    { name: 'the ALSEP end of the barbell walk', path: [[-55, -55], [CS.x + 1.5, CS.y + 2]], stride: 0.9, passes: 2 },
    { name: 'the geophone line (laid out, then the thumper shots back)', path: [[G[0].x - 0.5, G[0].y], [G[1].x, G[1].y]], stride: 0.8, passes: 3 },
    { name: 'round the descent stage (inspection)', path: [[-5.2, -1.5], [-3.5, -4.5], [0, -5.6], [3.6, -4.2], [5.4, 0], [3.8, 4.2], [0, 5.6], [-3.6, 4.0], [-5.2, 1.0]], stride: 0.7, passes: 2 },
  ],
  trampled: [
    { name: 'foot of the ladder', x: -4.8, y: -0.5, r: 2.4, n: 170 },
    { name: 'the rover unloaded and loaded, south and north of the LM', x: 0, y: -7, r: 2.6, n: 130 },
    { name: 'at the flag', ...FLAG, r: 1.5, n: 40 },
    { name: 'at the far UV camera', x: UVC.x, y: UVC.y, r: 1.3, n: 40 },
    { name: 'at the central station', x: CS.x, y: CS.y - 1.2, r: 2.6, n: 160 },
    { name: 'heat flow and the deep core', x: CS.x - 3, y: CS.y - 8, r: 3, n: 140 },
    { name: 'at the rover, the last stop', x: LRV.x, y: LRV.y, r: 3, n: 100 },
  ],
  trails: [
    { name: 'EVA-1 rover tracks out to Plum (Station 1)', path: EVA1_OUT, width: 1.3, albedo: 0.88, ruts: LRV_RUTS, source: 'ALSJ a16.trvsta1 readouts' },
    { name: 'EVA-1 rover tracks back by Buster to the ALSEP', path: EVA1_BACK, width: 1.3, albedo: 0.88, ruts: LRV_RUTS, source: 'ALSJ readouts; lines between estimated' },
    { name: 'EVA-2 rover tracks to Stone Mountain', path: EVA2, width: 1.3, albedo: 0.88, ruts: LRV_RUTS, source: 'ALSJ readouts (Stations 4-9); lines between estimated' },
    { name: 'EVA-3 rover tracks to North Ray and back to the last parking', path: EVA3, width: 1.3, albedo: 0.88, ruts: LRV_RUTS, source: 'ALSJ a16.trvsta11 readouts; the return estimated' },
  ],
  cables: [
    { name: 'geophone line, near part', from: { object: 'alsep16', own: [-0.3, 0, 0.1] }, to: { object: 'geophone16-2', back: 0 }, meander: 0.4, loop: false },
    { name: 'geophone line, far part', from: { object: 'geophone16-2', own: [0, 0, 0.02] }, to: { object: 'geophone16-3', back: 0 }, meander: 0.4, loop: false },
  ],
  printClear: [
    { ...CS, r: 0.6 },
    { ...nearCS(3, 0), r: 0.8 },
    { ...LRV, r: 1.8 },
    { ...UVC, r: 0.5 },
  ],
  printSeed: 0xa16,
  views: {
    orion: { eye: [-12, -10, 1.7], look: [0, 0, 1.8], what: "Orion's descent stage from the south-west, the far UV camera in its shadow" },
    'rover16-vip': { eye: [LRV.x - 7, LRV.y + 4, 1.7], look: [LRV.x, LRV.y, 0.8], what: 'the rover at the VIP site, Orion beyond' },
    alsep16: { eye: [CS.x + 12, CS.y + 10, 2.2], look: [CS.x - 4, CS.y - 2, 0.3], what: 'the Apollo 16 ALSEP from the north-east' },
  },
  sources: [
    'LROC "Coordinates of lunar anthropogenic targets" (28 July 2016); Wagner et al., Icarus 283 (2017) 92-103',
    'ALSJ A16 ALSEP deployment planimetric map on LROC M175179080LR (McInall, Jan 2017)',
    'Schaber, USGS Professional Paper 1048 chapter D1 (apollojournals.org/alsj/a16/D1_field_geo.pdf)',
    'Apollo Lunar Surface Journal, Apollo 16 (images16, a16.landing, a16.vip, a16.alsepoff, a16.heatflow, a16.thumper, a16.lrvload, trvsta1, trvsta11)',
    'Apollo 16 Lunar Surface Procedures, ALSEP layout Fig 3.4-3; IAU Gazetteer (Flag, Spook)',
  ],
};
