// Apollo 16: Orion's descent stage at the Descartes highlands (Cayley
// plains), 21-24 April 1972; John Young and Charles Duke. Draft site data
// (shape: ./draft.ts; frame and conventions as sim/apollo11.ts).
//
// SOURCES (short names used below)
//   LROC16   LROC "Coordinates of Lunar Anthropogenic Targets", 28 July 2016
//            (lroc.im-ldi.com/data/support/downloads/2016_LROC_Coordinates_of_Human_Features.pdf),
//            Wagner et al., Icarus 283 (2017) 92-103: LM, ALSEP (with the PSE),
//            LRV. Mean Earth frame, +-3 m.
//   ALSJ     Apollo Lunar Surface Journal, apollojournals.org/alsj/a16/ (pages named per item).
//   McInall  ALSJ "A16 ALSEP deployment planimetric map" on LROC M175179080LR
//            (Jan 2017), 20 m grid: positions read off it, +-2-3 m, and about
//            5% small against LROC (its CS is 71 W 72 S of the LM, LROC 75 W 76 S).
//   PP1048   USGS Professional Paper 1048, chapter D1 (Schaber, field geology
//            of Apollo 16), apollojournals.org/alsj/a16/D1_field_geo.pdf.
//   LSP      Lunar Surface Procedures, ALSEP planned layout Fig 3.4-3 (ALSJ a16.lsp197.jpg).
//   IAU      IAU Gazetteer of Planetary Nomenclature (planetarynames.wr.usgs.gov):
//            crater centres to two decimals of a degree (+-150 m).
import {
  LM_PADS, LRV_WHEELS, box4, cm, navPoints, out, siteRadius, xyFrom,
  type DraftDrive, type DraftObject, type SiteDataDraft,
} from './draft';

const LM = { lat: -8.9734, lon: 15.5011, elevation: 8 };
const R = siteRadius({ lm: LM });
const ll = (lat: number, lon: number) => {
  const p = xyFrom(LM.lat, LM.lon, R, lat, lon);
  return { x: cm(p.x), y: cm(p.y) };
};

/** The LM's +Z (hatch, ladder): azimuth about 264, six degrees south of west (ALSJ images16, from the Sun's azimuth in Duke's 4 o'clock pan). */
const FORWARD = 264;
/** ALSEP central station (LROC16). */
const CS = ll(-8.9759, 15.4986);
/** Offsets from the central station (McInall map estimates). */
const nearCS = (dx: number, dy: number) => ({ x: cm(CS.x + dx), y: cm(CS.y + dy) });
const LRV_PARK = ll(-8.9729, 15.5037);
const flag = out(330, 16);

const OBJECTS: DraftObject[] = [
  {
    id: 'descent-stage', name: "Orion's descent stage", kind: 'descent-stage', x: 0, y: 0, heading: FORWARD, contacts: LM_PADS,
    fix: { lat: LM.lat, lon: LM.lon, frame: 'LROC16' },
    source: 'LROC16: -8.9734, 15.5011, elevation 8 m; facing about 264 (ALSJ images16: "the LM is facing an azimuth of about 264")', basis: 'measured',
  },
  {
    id: 'lrv', name: 'Lunar Roving Vehicle, parked for the lift-off television', kind: 'lrv', ...LRV_PARK, heading: 165, contacts: LRV_WHEELS,
    fix: { lat: -8.9729, lon: 15.5037, frame: 'LROC16' },
    source: 'LROC16: -8.9729, 15.5037 (about 80 m east: PP1048 "approximately 80 m east of the LM"); heading 165 (ALSJ a16.vip: "Heading is 165"); ' +
      'Young: "parked on a slope of ... 5 or 6 or 7 degrees ... toward the lunar module"', basis: 'measured',
  },
  {
    id: 'flag', name: 'The flag (still standing, LROC)', kind: 'flag', x: cm(flag.x), y: cm(flag.y), heading: 0, contacts: [[0, 0]],
    source: 'McInall map: about 16 m at 330 deg (PP1048 Fig 1 draws it 8 m W 3 m S instead; the LROC-based map preferred). ALSJ: "next to a rock about 1/3 of a meter across"', basis: 'estimated',
  },
  {
    id: 'swc-staff', name: 'Solar wind composition staff (the foil went home)', kind: 'other', x: -14, y: 9, heading: 90, contacts: [[0, 0]], small: true,
    source: 'PP1048 Fig 1: about 15 m W 6 m N of the LM, a few metres beyond the flag; that the staff stayed is assumed (as Apollo 11)', basis: 'estimated',
  },
  {
    id: 'uvc', name: 'Far Ultraviolet Camera/Spectrograph on its tripod, in the LM\'s shadow', kind: 'uvc', x: -4, y: -7, heading: 300,
    contacts: [[0.4, 0], [-0.2, 0.35], [-0.2, -0.35]],
    source: 'Checklist: "15 feet from the LM in the spacecraft shadow" (ALSJ a16.lrvload); Young: "by the strut"; McInall map about 9 m at 210 deg; ' +
      'set "in a small, subdued crater with about a 3- to 4-degree slope". Pointing not recorded (heading estimated)', basis: 'estimated',
  },
  {
    id: 'uvc-battery', name: 'Far UV camera battery, set in the sunlight', kind: 'other', x: -1.5, y: -9, heading: 90, contacts: box4(0.2, 0.15), small: true,
    source: 'ALSJ a16.lrvload: the battery was set out in the sun beside the camera; place estimated', basis: 'estimated',
  },
  // ---- ALSEP (central station: LROC16; the rest McInall map estimates relative to it, against the LSP plan).
  {
    id: 'alsep-central', name: 'ALSEP central station', kind: 'alsep-central', ...CS, heading: 225, contacts: box4(0.33, 0.22),
    fix: { lat: -8.9759, lon: 15.4986, frame: 'LROC16' },
    source: 'LROC16: -8.9759, 15.4986, elevation 12 m (PP1048: ALSEP "about 3.5 m higher" than the LM); ALSJ alsepoff: "about the 10:30 position (45 degrees south of west)"; ' +
      'pulled "a few degrees counter clockwise" by the broken cable', basis: 'measured',
  },
  {
    id: 'pse', name: 'Passive Seismic Experiment', kind: 'pse', ...nearCS(3, 0), heading: 90, contacts: box4(0.28, 0.28),
    source: 'McInall map: about 3 m E of the central station (LSP plan: 10 ft E); LROC16 does not separate it from the central station', basis: 'estimated',
  },
  {
    id: 'rtg', name: 'SNAP-27 radioisotope generator', kind: 'rtg', ...nearCS(-2.5, 0), heading: 0, contacts: box4(0.22, 0.22),
    source: 'McInall map: about 2 m W of the central station (LSP plan: 13 ft W)', basis: 'estimated',
  },
  {
    id: 'lsm', name: 'Lunar Surface Magnetometer', kind: 'lsm', ...nearCS(-14, -2), heading: 0, contacts: [[0.6, 0], [-0.3, 0.52], [-0.3, -0.52]],
    source: 'McInall map: about 14 m W 2 m S of the central station; Mission Control (ALSJ a16.heatflow): "almost due west of the RTG"', basis: 'estimated',
  },
  {
    id: 'hfe', name: 'Heat Flow Experiment electronics box (its cable torn from the central station)', kind: 'other', ...nearCS(0, -6), heading: 90, contacts: box4(0.25, 0.15),
    source: 'McInall map: about 6 m S of the central station (LSP: "30 feet south"); Young: "It\'s broke right at the connector" (ALSJ a16.heatflow)', basis: 'estimated',
  },
  {
    id: 'hfe-probe-1', name: 'Heat flow probe 1 (emplaced, its cable on the ground)', kind: 'hfe-probe', ...nearCS(-5.5, -6), heading: 270, contacts: [[0, 0]], small: true,
    source: 'LSP plan: 18 ft W of the HFE box; "all the way in to the red mark" (ALSJ a16.heatflow); place estimated', basis: 'estimated',
  },
  {
    id: 'geophone-1', name: 'Active Seismic Experiment geophone 1 and its flag', kind: 'geophone', ...nearCS(-3, 7), heading: 287, contacts: [[0, 0]], small: true,
    source: 'ALSJ a16.thumper: first anchor "about eight feet north of the Central Station"; McInall map', basis: 'estimated',
  },
  {
    id: 'geophone-2', name: 'ASE geophone 2', kind: 'geophone', ...nearCS(-44, 20), heading: 287, contacts: [[0, 0]], small: true,
    source: 'ALSJ a16.thumper: "150 feet from the first", line on "a heading of 287 degrees"; McInall map', basis: 'estimated',
  },
  {
    id: 'geophone-3', name: 'ASE geophone 3', kind: 'geophone', ...nearCS(-87, 35), heading: 287, contacts: [[0, 0]], small: true,
    source: 'ALSJ a16.thumper: 300 ft from the first along 287; McInall map', basis: 'estimated',
  },
  {
    id: 'thumper', name: 'ASE thumper, thrown down after 19 shots', kind: 'tool', ...nearCS(-3, 13), heading: 40, contacts: box4(0.6, 0.06), lying: true, small: true,
    source: 'McInall map: about 3 m W 13 m N of the central station', basis: 'estimated',
  },
  {
    id: 'ase-mortar', name: 'ASE mortar package (three of its four grenades fired 23 May 1972)', kind: 'ase-mortar', ...nearCS(7, 10), heading: 330, contacts: box4(0.25, 0.2),
    source: 'McInall map: about 7 m E 10 m N of the central station (LSP plan: 58 ft NE); aim "about 330" (Young, ALSJ a16.thumper); stood on three legs, "not quite level"', basis: 'estimated',
  },
  {
    id: 'pse-cover', name: 'PSE thermal cover, discarded', kind: 'other', ...nearCS(44, -8), heading: 120, contacts: box4(0.4, 0.4), lying: true, small: true,
    source: 'McInall map: about 44 m E 8 m S of the central station', basis: 'estimated',
  },
  {
    id: 'alsep-subpallet', name: 'ALSEP sub-pallet and thermal bag, discarded', kind: 'other', ...nearCS(-6, 18), heading: 200, contacts: box4(0.5, 0.35), lying: true, small: true,
    source: 'McInall map: "within about 25 m north and west of the central station"; place estimated', basis: 'estimated',
  },
  {
    id: 'alsd', name: 'Apollo lunar surface drill and core stem rack, left', kind: 'tool', ...nearCS(-8, -9), heading: 10, contacts: box4(0.6, 0.15), lying: true, small: true,
    source: 'McInall map (drill and rack near the deep core, about 3 m W 9 m S of the central station); place estimated', basis: 'estimated',
  },
];

// ---- Rover traverses (LRV navigation readouts, ALSJ: bearing TO the LM, range km).
const st1 = navPoints([[87, 1.4]])[0], st2 = navPoints([[87, 0.8]])[0];
const DRIVES: DraftDrive[] = [
  {
    name: 'EVA-1 out to Station 1 (Plum, on the rim of Flag)',
    path: [[0, -12], ...navPoints([[33, 0.1], [43, 0.2], [72, 0.3], [89, 0.4], [91, 0.5], [89, 0.7], [89, 1.0], [87, 1.1], [86, 1.2]]), st1],
    passes: 1, source: 'ALSJ a16.trvsta1 readouts (outbound heading 274); start just south of the LM (McInall: about 7 m S after unloading)', basis: 'derived',
  },
  {
    name: 'EVA-1 Station 1 to Station 2 (Buster) and back to the ALSEP',
    path: [st1, [-1150, -40], st2, [-500, -60], [-200, -70], [CS.x + 10, CS.y - 28], [-30, -30], [0, 10]],
    passes: 1, source: 'Stations from ALSJ readouts (Station 2: "087 ... 0.8"); the line between them estimated; ALSEP stop ALSJ: "about 35 meters SSE of the Central Station on a heading of 195"', basis: 'estimated',
  },
  {
    name: 'EVA-2 south to Stone Mountain (Stations 4, 5, 6) and back by Stations 8 and 9',
    path: [[0, 10], [40, -400], ...navPoints([[0, 1.5], [355, 3.0], [354, 4.1], [353, 3.5], [357, 3.1], [11, 2.9], [7, 2.6], [5, 1.5]]), [60, -200], [0, 10]],
    passes: 1, source: 'Stations 4 (354/4.1), 5 (353/3.5), 6 (357/3.1), 8 (011/2.9), 9 (007/2.6) from ALSJ readouts; the intermediate points estimated', basis: 'estimated',
  },
  {
    name: 'EVA-3 north to Station 11 (North Ray) and back by Station 13 (Shadow Rock)',
    path: [[0, 10], ...navPoints([[162, 0.1], [180, 0.3], [188, 0.4], [195, 0.6], [195, 0.9], [189, 1.2], [195, 1.4], [193, 1.7], [195, 1.9], [195, 2.2], [192, 2.6], [191, 3.1], [190, 3.4], [186, 3.7], [183, 3.9], [181, 4.0], [180, 4.1], [179, 4.4], [179, 4.5], [184, 3.8], [190, 2.6], [193, 1.4], [190, 0.5]]), [LRV_PARK.x, LRV_PARK.y]],
    passes: 1, source: 'ALSJ a16.trvsta11 outbound readouts (162/0.1 ... 179/4.4); Station 13 "358, 184, 6.5, 3.8"; the return line estimated; ends at the VIP site (LROC16)', basis: 'derived',
  },
];

// ---- Crater centres from the IAU Gazetteer (two decimals) or from the station figures.
const flagC = ll(-8.97, 15.45);
const spook = ll(-8.98, 15.48);
const buster = { x: st2[0], y: st2[1] + 45 };

export const A16: SiteDataDraft = {
  id: 'a16',
  mission: 'Apollo 16',
  lmName: 'Orion',
  siteName: 'Descartes',
  lm: { ...LM, source: 'LROC16 (Wagner et al. 2017): -8.9734, 15.5011, elevation 8 m, +-3.0 m' },
  frames: { LROC16: { lat: LM.lat, lon: LM.lon, source: 'LROC 2016 coordinates (Wagner et al. 2017)' } },
  forwardBearing: FORWARD,
  forwardSource: 'ALSJ images16: "the LM is facing an azimuth of about 264 (six degrees south of west)"',
  forwardBasis: 'derived',
  tilt: { deg: 3, toward: 84, source: 'Young (ALSJ a16.landing, technical debrief): "almost zero roll ... 3 degrees - pitchup" (nose up: leaning back, towards the east)', basis: 'measured' },
  keepOut: 2000,
  disc: { x: 0, y: -30, r: 110 },
  objects: OBJECTS,
  craters: [
    {
      name: 'LM crater (subdued; Orion on its western wall)', x: 40, y: 0, radius: 90, depth: 6, rim: 0.8,
      source: 'PP1048 p.27: "The LM landed on the western wall of a very subdued crater, approximately 180 m in diameter"; Station 10\' on its western rim crest; ' +
        'centre and depth estimated (Young\'s 3 deg pitch-up and the LROC elevations LM 8, LRV 10 m fit it)', basis: 'estimated',
    },
    {
      name: 'Fresh crater east of the LM', x: 25, y: 2, radius: 15, depth: 3, rim: 0.4,
      source: 'PP1048 Fig 3: "relatively fresh 30-m-diameter crater 10 m east of the LM"; depth estimated', basis: 'estimated',
    },
    {
      name: 'Small crater by the -Z footpad', ...(() => { const p = out(84, 6.5); return { x: cm(p.x), y: cm(p.y) }; })(), radius: 1.2, depth: 0.3, rim: 0.05,
      source: 'Duke (ALSJ eva1prelim): "within 3 meters of the minus-Z footpad there\'s a hole"; size estimated', basis: 'estimated',
    },
    {
      name: 'Flag', ...flagC, radius: 145, depth: 40, rim: 4,
      source: 'PP1048: "290 m in diameter ... and 40 m deep"; centre IAU -8.97, 15.45 (Wikipedia gives 240 m); rim estimated', basis: 'derived',
    },
    {
      name: 'Plum (on the south-east rim of Flag; Station 1)', x: st1[0], y: st1[1] + 20, radius: 15, depth: 5, rim: 0.8,
      source: 'PP1048: "Plum crater, 30 m across and 5 m deep, is on the rim of Flag crater"; Station 1 at 1.4 km (088 to the LM); place estimated beside the station', basis: 'estimated',
    },
    {
      name: 'Spook', ...spook, radius: 185, depth: 25, rim: 2,
      source: 'PP1048 and ALSJ sta2: 370 m; centre IAU -8.98, 15.48 (ALSJ: "near rim ... about a half kilometer WSW of the LM"); depth estimated (old, subdued)', basis: 'derived',
    },
    {
      name: 'Buster (Station 2 on its south rim)', ...buster, radius: 45, depth: 12, rim: 1.5,
      source: 'PP1048: "Buster crater (90 m diameter)", "about 100 m north of Spook crater", Station 2 "approximately 850 m west of the LM" on its south rim; depth estimated', basis: 'estimated',
    },
    {
      name: 'Halfway', x: buster.x - 155, y: buster.y, radius: 50, depth: 12, rim: 1.2,
      source: 'PP1048: "Halfway crater, 155 m west of Buster"; diameter about 100 m (Young; ALSJ: about a third of Flag); depth estimated', basis: 'estimated',
    },
  ],
  walks: [
    { name: 'ladder to the flag and the SWC', path: [[-4.6, -0.5], [-7, 6], [flag.x, flag.y], [-14, 9]], stride: 0.75, passes: 3, source: 'Estimated from the map positions', basis: 'estimated' },
    { name: 'ladder to the far UV camera (in the shadow)', path: [[-4.6, -0.5], [-4.5, -4], [-4, -6.5]], stride: 0.7, passes: 4, source: 'Estimated', basis: 'estimated' },
    { name: 'LM to the ALSEP (carrying the packages on the barbell)', path: [[-3, -3], [-30, -30], [-60, -60], [CS.x + 1, CS.y + 2]], stride: 0.9, passes: 2, source: 'Estimated (the ALSEP was carried, not driven)', basis: 'estimated' },
    { name: 'the geophone line (Young laying it out, then the 19 thumper shots back)', path: [[CS.x - 3, CS.y + 7], [CS.x - 44, CS.y + 20], [CS.x - 87, CS.y + 35]], stride: 0.8, passes: 3, source: 'ALSJ a16.thumper; McInall map', basis: 'derived' },
  ],
  trampled: [
    { name: 'foot of the ladder', x: -4.8, y: -0.5, r: 2.6, n: 200 },
    { name: 'the LRV unloading and loading, south and north of the LM', x: 0, y: -7, r: 3, n: 140 },
    { name: 'at the flag', x: cm(flag.x), y: cm(flag.y), r: 1.6, n: 50 },
    { name: 'at the far UV camera', x: -4, y: -7, r: 1.4, n: 40 },
    { name: 'ALSEP central station', x: CS.x, y: CS.y, r: 4, n: 260 },
    { name: 'heat flow and the deep core', x: CS.x - 2, y: CS.y - 8, r: 4, n: 180 },
    { name: 'at the VIP site (the LRV)', x: LRV_PARK.x, y: LRV_PARK.y, r: 3, n: 90 },
  ],
  drives: DRIVES,
  landmarks: [
    { name: 'North Ray crater (Station 11; House Rock)', ...ll(-8.82, 15.48), size: 1000, relief: 230, note: 'about 4.7 km N; 1,000-1,100 m across, about 230 m deep, inner walls 30-35 deg; House Rock about 12 m high, 16 x 20 m', source: 'IAU Gazetteer 4342 (-8.82, 15.48, 0.95 km); ALSJ sta11', basis: 'derived' },
    { name: 'South Ray crater', ...ll(-9.15, 15.38), size: 680, note: 'about 6.5 km SW (PP1048: "5.7 km to the southwest"); its bright rays cross the site', source: 'IAU Gazetteer 5659; PP1048', basis: 'derived' },
    { name: 'Baby Ray crater', ...ll(-9.09, 15.41), size: 165, note: 'about 0.16-0.17 km across', source: 'IAU Gazetteer 536', basis: 'derived' },
    { name: 'Stone Mountain (Station 4 on its slope)', ...(() => { const p = out(174, 4100); return { x: Math.round(p.x), y: Math.round(p.y) }; })(), relief: 140, note: 'Station 4 about 130-140 m above the LM on "about a 20-degree slope" (crew estimate); Cinco craters', source: 'ALSJ sta4: "a bearing and range of 354/4.1"', basis: 'derived' },
  ],
  terrain: [
    'Cayley plains: broadly undulating, sloping south-west; "the maximum relief within a radius of 400 m from the LM site is 25 m" (PP1048 p.21-22). Station 1 is 45 m below the LM.',
    'Orion stands on the western wall of a subdued 150-180 m crater, pitched up about 3 deg with almost no roll; Young: "Twenty-five meters either way and we would have been on a 10-degree slope."',
    'The LRV was parked on a 5-10 deg slope down towards the LM (Young).',
    'The game height map (2880 x 1440, about 3.8 km a pixel) reads +37 m at the LM against LROC +8 m, so the site sits about 30 m high; no crater under a few km is in it: the named craters must be pressed in (craters above) to exist at all.',
    'Stone Mountain (EVA-2) rises 130-140 m within 4 km south, the slope at Station 4 about 20 deg: the height map shows the rise only coarsely (about +150 m 4.5 km south-east).',
    'North Ray (EVA-3) is a 1 km, 230 m deep crater with 30-35 deg walls 4.7 km north: too steep for any landing; well beyond the 2 km zone.',
  ],
  sources: [
    'LROC Coordinates of Lunar Anthropogenic Targets, 28 July 2016 (Wagner et al., Icarus 283, 2017, 92-103)',
    'Apollo Lunar Surface Journal, Apollo 16: apollojournals.org/alsj/a16/ (images16, a16.landing, a16.vip, a16.alsepoff, a16.heatflow, a16.thumper, a16.lrvload, trvsta1, trvsta11, sta2, sta4, sta11, sta13)',
    'ALSJ A16 ALSEP deployment planimetric map on LROC M175179080LR (McInall, Jan 2017)',
    'Schaber, USGS Professional Paper 1048 chapter D1 (apollojournals.org/alsj/a16/D1_field_geo.pdf)',
    'Apollo 16 Lunar Surface Procedures, ALSEP layout Fig 3.4-3',
    'IAU Gazetteer of Planetary Nomenclature: North Ray (4342), South Ray (5659), Baby Ray (536)',
  ],
};
