# Heritage sites

The historic landing sites as they are now, from published coordinates and the crews' own records. Built
2026-12-14: Tranquility Base (Apollo 11), the Apollo 12 site (Intrepid and Surveyor 3), the Apollo 14
site (Antares, Fra Mauro), and Apollo 15 (Hadley Base, Falcon), 16 (Descartes, Orion) and 17
(Taurus-Littrow, Challenger), each with its Lunar Roving Vehicle parked where the crew left it.

## How it is built

| File | Role |
|---|---|
| `src/sim/heritage/types.ts` | **The interface**: `SiteData` (and `SiteObjectData`, `CraterData`, `WalkData`, `TrampleData`, `TrailData`, `DiscData`, `CableData`, `LevelData`, `ViewData`), with the rules for adding a site in its header. |
| `src/sim/heritage/geom.ts` | Shared figures and helpers data modules may use: `LM` (descent stage), `LM_CONTACTS`, `MESA_FOOT`, `out`, `box4`, `tri3`, `offsetOf`. |
| `src/sim/heritage/site.ts` | `HeritageSite`: frame (offsets to latitude/longitude and back), craters pressed into the ground, levelling, discs, warnings, obstacles, boot prints, trails, views, the info table. Same code for every site. |
| `src/sim/heritage/index.ts` | `SITES` and the questions asked of all of them: `withHeritage` (the physics' ground, used by `landings.ts`), `inHeritageDisc` (rocks kept off), `heritageCaution` / `heritageNear` / `heritageObstacle`, `findView`. |
| `src/sim/apollo11.ts` | Apollo 11's data (`APOLLO11`) and its old single-site names (kept; its tests unchanged). |
| `src/sim/heritage/apollo12.ts`, `apollo14.ts`, `apollo15.ts`, `apollo16.ts`, `apollo17.ts` | The other sites' data, sources in their headers. |
| `src/render/heritage.ts` | `modelBuilders()` by kind (`registerModel` for new kinds; an unknown kind is drawn as a grey block), `siteHardwareJob`, `siteGroundJob` (one disc). |
| `src/render/heritagemodels.ts` | Surveyor 3, ALSEP pieces (central station, RTG, PSE, LSM, SWS, SIDE, CCIG, CPLEE, mortar package, subpallet, geophone flags), MET, erectable S-band antenna, standing flag (matte nylon, about 30% of the light on one face shows through the other: `FLAG_TRANSMIT`, `flagSunFrom`), golf ball. |
| `src/render/lrv.ts` | The Lunar Roving Vehicle (kind `lrv`): 3.1 m, 2.29 m wheelbase, 1.83 m tread, 81.8 cm wire-mesh wheels; 13 merged parts, about 12k triangles, five materials of its own. |
| `src/render/alsepmodels.ts` | Apollo 15-17 hardware: heat flow box and probe tops, far UV camera, battery, gravimeter (LSG), LEAM, LACE, SEP transmitter and reels, geophone module, 300-cube LRRR, tools, figure, traverse gravimeter. |
| `src/render/apollo11.ts` | Apollo 11's models (descent stage, flag lying, PSEP, LRRR, TV, PLSS, ...), shared by all sites. |

Cost: a site's hardware is built the first time the camera is within 30 km of it; only the ground disc nearest
the camera is drawn (the patch has one hole, `GroundMaterial.hole`, so the shader does not change with the
number of sites: no shader change was needed). A site away from the camera costs a few sums a frame.

## Adding a site

1. `src/sim/heritage/<id>.ts` exporting a `SiteData` (pure data; import only `./types` and `./geom`).
   Anchor (descent stage) from the LROC table; every object with a `source`; anything placed by estimate
   says so and sets `estimated: true`.
2. Add it to `SITE_DATA` in `src/sim/heritage/index.ts`.
3. New kinds of hardware: a builder registered in `render/heritage.ts` (or `registerModel`).
4. `src/sim/heritage/heritage.test.ts` and `src/render/heritage.test.ts` check every listed site.

LROC's 2016 table ("Coordinates of lunar anthropogenic targets", the source of Wagner et al. 2017) also
gives Apollo 15: LM 26.13239 N 3.63330 E -1931 m, ALSEP 26.13406 N 3.62991 E, PSE 26.13410 N 3.62980 E, LRV
26.13174 N 3.63803 E; Apollo 16: LM 8.9734 S 15.5011 E 8 m, ALSEP 8.9759 S 15.4986 E 12 m, LRV 8.9729 S
15.5037 E 10 m; Apollo 17: LM 20.1911 N 30.7723 E -2626 m, ALSEP 20.1923 N 30.7655 E -2622 m, LRV 20.1896 N
30.7769 E -2628 m, SEP 20.1920 N 30.7768 E -2627 m.

## Features added for Apollo 15-17 (generic)

- `SiteObjectData.tilt` `{deg, toward}`: a measured lean imposed instead of the plane through the ground; set as low as
  it goes with no contact under the ground (Falcon: 11.0 deg towards 141; her forward pads stand a little clear).
- `TrailData.ruts` `{gauge, width}`: two dark lines instead of one strip (`geom.ts LRV_RUTS`: 1.83 m gauge). Drawn in the
  discs only, as albedo (the 1 m disc grid makes them soft).
- `SiteData.channels`: a trough along a polyline (width rim to rim, depth, floor width, eased in at the ends), pressed
  into the physics' ground with the craters (`site.ts channelHeight`). Hadley Rille: 1.2 km wide, 350 m deep, a sketched
  line through Stations 9A, 10 and Elbow. Its walls are smoothstep-shaped: steepest about 45 deg (real: about 25-30).
- One adjuster for physics and drawing: `heritageAdjuster(body, plain ground)` (sites' levels, craters, channels) is what
  `withHeritage` lays over the physics' ground, and `landings.ts groundAdjust` hands the same function to the drawn
  terrain patch (`PatchOptions.adjust`, applied at each lattice vertex before the rim eases into the globe), so the rocks,
  the eye height, the terrain shadows and the disc rims all follow it. Before this the patch had none of it (only the
  discs showed craters; levels and the rille were missing outside them). The far globe (about 3.8 km a vertex) still
  cannot show the rille: it appears within the patch, about 20 km round the point below.
- `parkingSpot(site, ground)` (index.ts, `PARKING`): where `space.apollo.view` sets the ship down: from 2.3 km west, then
  other bearings and ranges up to 4.6 km, outside every zone (+200 m), no channel within 250 m, slope under 8 deg over 20
  and 60 m. Apollo 15's lands 2.3 km at bearing 330 (west is the rille's floor); the others still 2.3 km west.
- `geom.ts`: `navPoints` (LRV navigation readouts: bearing to the LM, km), `LRV_CONTACTS`, `LRV_RUTS`.

## Apollo 15-17 views

`space.apollo.view(name)`: `falcon`, `rover15-tv`, `alsep15`, `rille-rim` (into the rille from the east rim), `rille-north` (along it from the rim), `rille-floor` (on its floor) (Apollo 15); `orion`, `rover16-vip`,
`alsep16`, `uvc` (Apollo 16); `challenger`, `rover17-vip`, `alsep17`, `sep17`, `lsg`, `tge` (Apollo 17); and one per
object (`rover15`, `lrrr15`, `flag16`, ...), or `apollo15` etc. for the descent stage.

## Protection

Owner, 2026-12-14: nothing is refused. Each site has a 2 km heritage zone: the landing autopilot flies an
aim inside it with a warning naming the site; the landing display and HUD warn inside it and mark it.
Coming down on a descent stage (12 m) or on Surveyor 3 (4 m) is a crash (`obstacle` radius per object).

## Levelling

The Moon's height map is about 4 km a sample with generated detail on it. At Fra Mauro that left a 26 deg
slope across the Apollo 14 ALSEP (the real site is nearly level: LM -1062 m, ALSEP -1064 m). A site may
carry `level`: within its radius the ground is laid to the measured elevations, easing back to the game's
ground. Apollo 12 and 14 have one; Tranquility Base has none (its ground is unchanged).

## Estimated, not measured

- The Apollo 12 and 14 LMs' headings (taken as due west).
- Crater sizes at Apollo 12 and 14: by eye from LROC NAC images (about 10 m); all depths.
- Apollo 12: RTG, CCIG side, flag, SWC staff, PLSS backpacks, bags; Surveyor 3's heading.
- Apollo 14: RTG, CPLEE, MET (at the MESA, per the ALSJ), flag, TV, S-band antenna, golf balls and javelin
  (distances from A. Saunders' 2021 work, directions from the ALSJ), PLSS backpacks, bags.
- Apollo 11: as before (see `sim/apollo11.ts`).
- Apollo 15: the LM's yaw (west), the rover's heading (285, from "facing slightly to the right of the LM"), the flag,
  the RTG (planned place), hammer, Fallen Astronaut and plaque; the pad crater's shape (two bowls under the rear pads);
  crater depths; Hadley Rille's line; the traverse lines between navigation fixes (which drifted 100-290 m).
- Apollo 16: the ALSEP pieces but the central station (read off the ALSJ's LROC-based map, +-2-3 m), the flag, the
  far UV camera and battery, the LM crater's centre and depth, EVA-2's line.
- Apollo 17: the LM's yaw (west), the rover's heading (255), the TGE, the instruments' facings but where quoted,
  crater depths, the traverse lines (Haase et al. digitised the real ones: PDS Imaging annex).

## Not done

- Wheel ruts of the MET and of the rovers are not drawn as ruts: the tracks are a darker trail (albedo,
  as orbital images show them) with boot prints.
- Prints and trails are drawn only inside the discs; the long walks (Apollo 12 to Sharp crater, Apollo 14
  to Cone crater) are not drawn beyond them.
- Rovers are not kept out (see `docs/rovers.md`).
- Far landmarks of Apollo 15-17 (Hadley Delta, the Apennine Front, North and South Ray, Stone Mountain, the Taurus
  massifs, the Lee-Lincoln scarp, Shorty) are not pressed in: the height map shows the massifs only coarsely.
- The rovers' wheels have no individual ruts beyond the discs; the hard-to-see Apollo 17 fender repair went home.
