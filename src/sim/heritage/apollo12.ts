// The Apollo 12 site, Ocean of Storms, as it is now: the descent stage of
// the lunar module Intrepid (landed 19 November 1969), on the north-west rim
// of Surveyor crater; Surveyor 3 (landed 20 April 1967) on the crater's
// eastern inner wall, its television camera, scoop and some tubing cut off and
// taken home by Conrad and Bean; the ALSEP some 130 m north-west of the LM;
// the flag, still standing (LROC sees its shadow); what was thrown out before
// lift-off; the boot prints.
//
// POSITIONS AND THEIR SOURCES (offsets: m east, north of the LM's centre)
//   LM            3.0128 S, 23.4219 W (336.5781 E), -1422 m: LROC "Coordinates
//                 of lunar anthropogenic targets" (28 July 2016), Wagner et
//                 al., Icarus 283 (2017) 92-103; +-2.2 m.
//   Surveyor 3    3.0162 S, 23.4180 W (336.5820 E), -1433 m, +-2.6 m (same
//                 table): (+118.0, -103.0), 157 m at bearing 131. (NASA: "535
//                 feet", 163 m, from the LM.)
//   ALSEP         Central station 3.0098 S, 23.4249 W; PSE 3.0099 S, 23.4248 W
//                 (same table): (-90.8, +90.9) and (-87.7, +87.9). ALSJ
//                 "ALSEP deployment" (a12.alsepdep): SWE (the solar wind
//                 spectrometer) 4 m south of the central station; the LSM
//                 (magnetometer) at the end of its cable, "50 ft SSE"; the
//                 SIDE "60 feet SSW" / "southwest" (taken at 214 deg), the
//                 CCIG "3 to 5 feet from the SIDE". The RTG's place: estimated.
//   Craters       Surveyor, Head, Bench and Sharp measured by eye from the
//                 annotated LROC NAC image M104662862R (LROC post 141, about
//                 1.08 m a pixel, north up), to some 10 m; depths are not
//                 measured: taken from the usual depth/diameter of such
//                 craters and, for Surveyor crater, so that Surveyor 3 stands
//                 on about 11 deg of slope (the crew: "this crater isn't as
//                 steep as we thought").
//   The ground    Laid to LROC's elevations within 250 m (LM -1422 m, ALSEP
//                 -1422 m, PSE -1423 m), easing back over 300 m; Surveyor
//                 crater pressed in after (Surveyor 3 at -1433 m: the bowl puts
//                 it about 10 m down).
//   Heading       The LM's yaw on the ground is not in the sources used here:
//                 taken as due west, as the approach ran (estimated).
//   Everything else (flag, SWC staff, PLSS backpacks, jettison bags): placed
//                 by estimate near the LM, as at Tranquility Base.
import { LM, LM_CONTACTS, box4, tri3 } from './geom';
import type { SiteData, SiteObjectData } from './types';

const LROC = 'LROC 2016 coordinates (Wagner et al. 2017)';
const CS = { x: -90.8, y: 90.9 };
const at = (bearing: number, range: number, from = CS) => ({
  x: +(from.x + range * Math.sin((bearing * Math.PI) / 180)).toFixed(2),
  y: +(from.y + range * Math.cos((bearing * Math.PI) / 180)).toFixed(2),
});
const SIDE = at(214, 18.3);
const LSM = at(157, 15.2);
const SURVEYOR = { x: 118.0, y: -103.0 };

const objects: SiteObjectData[] = [
  {
    id: 'intrepid', name: "Intrepid's descent stage", kind: 'descent-stage', x: 0, y: 0, heading: 270,
    contacts: LM_CONTACTS, sink: LM.padSink, obstacle: 12,
    source: `${LROC}: 3.0128 S, 336.5781 E, -1422 m, +-2.2 m; heading estimated (due west)`,
  },
  {
    id: 'surveyor3', name: 'Surveyor 3, without its camera and scoop (taken home by Apollo 12)', kind: 'surveyor', ...SURVEYOR, heading: 200,
    contacts: tri3(2.1), obstacle: 4, maxTilt: 16,
    source: `${LROC}: 3.0162 S, 336.5820 E, -1433 m, +-2.6 m; its heading estimated`,
  },
  {
    id: 'alsep12', name: 'ALSEP central station (Apollo 12)', kind: 'alsep-central', ...CS, heading: 180,
    contacts: box4(0.35, 0.3),
    source: `${LROC}: ALSEP 3.0098 S, 336.5751 E; electrical connections on its south face (ALSJ)`,
  },
  {
    id: 'pse12', name: 'Passive Seismic Experiment (Apollo 12), under its thermal skirt', kind: 'pse', x: -87.7, y: 87.9, heading: 90,
    contacts: box4(0.2, 0.2),
    source: `${LROC}: PSE 3.0099 S, 336.5752 E ("ten feet to the east" of the central station, ALSJ)`,
  },
  {
    id: 'sws12', name: 'Solar Wind Spectrometer', kind: 'sws', x: CS.x, y: CS.y - 4.0, heading: 90,
    contacts: tri3(0.35),
    source: 'ALSJ a12.alsepdep: "4 meters south of the Central Station"',
  },
  {
    id: 'lsm12', name: 'Lunar Surface Magnetometer', kind: 'lsm', ...LSM, heading: 90,
    contacts: tri3(0.4),
    source: 'ALSJ a12.alsepdep: "50 ft SSE of the Central Station", "pointed exactly east"',
  },
  {
    id: 'side12', name: 'Suprathermal Ion Detector (SIDE)', kind: 'side', ...SIDE, heading: 200,
    contacts: tri3(0.25),
    source: 'ALSJ a12.alsepdep: carried "60 feet SSW" (also "southwest") of the Central Station: taken at 214 deg',
  },
  {
    id: 'ccig12', name: 'Cold Cathode Ion Gauge', kind: 'ccig', x: SIDE.x - 1.0, y: SIDE.y - 0.7, heading: 200,
    contacts: box4(0.1, 0.08), small: true,
    source: 'ALSJ: "3 to 5 feet from the SIDE"; side estimated', estimated: true,
  },
  {
    id: 'rtg12', name: 'SNAP-27 radioisotope generator', kind: 'rtg', x: CS.x - 3.2, y: CS.y + 0.6, heading: 90,
    contacts: box4(0.2, 0.2),
    source: 'A few metres from the central station on its power cable; place estimated', estimated: true,
  },
  {
    id: 'flag12', name: 'The flag, still standing, bleached white', kind: 'flag-standing', x: -9.5, y: 5.5, heading: 150,
    contacts: [[0, 0]],
    source: 'LROC sees its shadow (standing); place estimated', estimated: true,
  },
  {
    id: 'swc12-staff', name: 'Solar wind experiment staff (the sheet went home)', kind: 'swc-staff', x: 5.5, y: 8.0, heading: 90,
    contacts: [[0, 0]], small: true,
    source: 'Deployed "near the LM at the start of the EVA" (ALSJ); place estimated', estimated: true,
  },
  ...([[-7.0, -2.4, 200], [-8.2, 1.0, 120]] as const).map(([x, y, h], i): SiteObjectData => ({
    id: `plss12-${i + 1}`, name: `Portable life support system (${i ? 'Bean' : 'Conrad'})`, kind: 'plss', x, y, heading: h, lying: true,
    contacts: box4(0.33, 0.23), small: true, source: 'Thrown out of the hatch before lift-off; place estimated', estimated: true,
  })),
  ...([[-6.2, 1.9, 35], [-9.0, -2.0, 300]] as const).map(([x, y, h], i): SiteObjectData => ({
    id: `bag12-${i + 1}`, name: 'Jettison bag', kind: 'bag', x, y, heading: h, lying: true,
    contacts: box4(0.25, 0.15), small: true, source: 'Thrown out before lift-off; place estimated', estimated: true,
  })),
];

const EYE = 'Measured by eye from LROC NAC M104662862R (annotated, LROC post 141), ~10 m; depth estimated';

export const APOLLO12: SiteData = {
  id: 'apollo12',
  name: 'Apollo 12 site',
  mission: 'Apollo 12',
  centreName: "Intrepid's descent stage",
  body: 'moon',
  anchor: { lat: -3.0128, lon: -23.4219, elevation: -1422, source: `${LROC}: 3.0128 S, 336.5781 E, -1422 m, +-2.2 m` },
  forwardBearing: 270,
  forwardSource: 'Not in the sources used: taken as due west, along the approach (estimated)',
  keepOut: 2000,
  discs: [
    { name: 'Intrepid and Surveyor 3', x: 55, y: -48, radius: 100 },
    { name: 'the Apollo 12 ALSEP', x: -93, y: 83, radius: 35 },
  ],
  objects,
  craters: [
    { name: 'Surveyor crater', x: 63, y: -98, radius: 100, depth: 16, rim: 2, source: EYE },
    { name: 'Head crater', x: -141.5, y: -29, radius: 55, depth: 11, rim: 1.5, source: EYE },
    { name: 'Bench crater', x: -233, y: -211, radius: 28, depth: 6, rim: 1, source: EYE },
    { name: 'Sharp crater', x: -364, y: -245, radius: 7.5, depth: 1.8, rim: 0.3, source: EYE },
  ],
  level: {
    radius: 250, fade: 300,
    points: [
      { x: -90.8, y: 90.9, elevation: -1422, source: `${LROC}: ALSEP -1422 m` },
      { x: -87.7, y: 87.9, elevation: -1423, source: `${LROC}: PSE -1423 m` },
    ],
  },
  walks: [
    { name: 'LM to the ALSEP (EVA-1, the barbell carry, and back)', path: [[-3.5, 2.5], [-30, 25], [-60, 55], [-80, 75], [-89, 86]], stride: 0.85, passes: 4 },
    { name: 'round the ALSEP', path: [[-90, 86], [-86, 80], [LSM.x, LSM.y + 1], [-95, 79], [SIDE.x + 1, SIDE.y + 1], [-92, 89]], stride: 0.7, passes: 2 },
    { name: 'EVA-2 west towards Head crater', path: [[-4.5, -0.5], [-25, -5], [-45, -10]], stride: 0.9, passes: 1 },
    { name: 'down into Surveyor crater from the south (EVA-2)', path: [[85, -178], [105, -150], [116, -108]], stride: 0.75, passes: 1 },
    { name: 'from Surveyor 3 back up to the LM', path: [[115, -100], [95, -75], [60, -40], [25, -12], [3.5, -2.5]], stride: 0.9, passes: 1 },
    { name: 'round the descent stage (inspection)', path: [[-5.2, -1.5], [-3.5, -4.5], [0, -5.6], [3.6, -4.2], [5.4, 0], [3.8, 4.2], [0, 5.6], [-3.6, 4.0], [-5.2, 1.0]], stride: 0.7, passes: 2 },
  ],
  trampled: [
    { name: 'foot of the ladder', x: -5.4, y: 0, r: 2.4, n: 160 },
    { name: 'at the MESA', x: -3.4, y: 3.4, r: 2.0, n: 110 },
    { name: 'at the SEQ bay', x: 3.4, y: -3.4, r: 2.0, n: 90 },
    { name: 'at the flag', x: -9.5, y: 5.5, r: 1.5, n: 40 },
    { name: 'at the SWC staff', x: 5.5, y: 8.0, r: 1.0, n: 20 },
    { name: 'round Surveyor 3 (cutting off the camera and scoop)', x: SURVEYOR.x, y: SURVEYOR.y, r: 3.6, n: 220 },
    { name: 'at the central station', x: CS.x, y: CS.y - 1.2, r: 2.6, n: 150 },
    { name: 'at the PSE', x: -87.7, y: 87.9, r: 2.0, n: 60 },
    { name: 'at the magnetometer', x: LSM.x, y: LSM.y, r: 1.5, n: 40 },
    { name: 'at the SIDE', x: SIDE.x, y: SIDE.y, r: 1.6, n: 45 },
  ],
  trails: [
    { name: 'the walked path to the ALSEP (dark in LROC images)', path: [[-3.5, 2.5], [-30, 25], [-60, 55], [-89, 86]], width: 2.5, albedo: 0.93, source: 'LROC NAC M104662862R' },
  ],
  printClear: [
    { x: CS.x, y: CS.y, r: 0.6 },
    { x: -87.7, y: 87.9, r: 0.9 },
    { x: SURVEYOR.x, y: SURVEYOR.y, r: 1.1 },
  ],
  printSeed: 0xa12,
  views: {
    'surveyor-crater': { eye: [10, -40, 3], look: [100, -110, -8], what: 'Surveyor crater from its north-west rim, Surveyor 3 on the far wall' },
    'intrepid-surveyor': { eye: [128, -112, 2.5], look: [0, 0, 2], what: 'from Surveyor 3 up the crater wall to Intrepid' },
    alsep12: { eye: [-100, 76, 2.2], look: [-90, 89, 0.3], what: 'the Apollo 12 ALSEP from the south-west' },
    overview12: { eye: [-30, 40, 25], look: [60, -60, -5], what: 'the Apollo 12 site from 25 m up: Intrepid, Surveyor crater, Surveyor 3' },
  },
  sources: [
    'LROC "Coordinates of lunar anthropogenic targets" (28 July 2016); Wagner et al., Icarus 283 (2017) 92-103',
    'LROC NAC M104662862R, annotated (LROC post 141, "First Look: Apollo 12 and Surveyor 3")',
    'Apollo Lunar Surface Journal: Apollo 12 ALSEP deployment; Surveyor Crater and Surveyor III',
  ],
};
