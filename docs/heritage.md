# Heritage sites

The historic landing sites as they are now, from published coordinates and the crews' own records. Built
2026-12-14: Tranquility Base (Apollo 11), the Apollo 12 site (Intrepid and Surveyor 3) and the Apollo 14
site (Antares, Fra Mauro). Apollo 15, 16 and 17 slot in the same way.

## How it is built

| File | Role |
|---|---|
| `src/sim/heritage/types.ts` | **The interface**: `SiteData` (and `SiteObjectData`, `CraterData`, `WalkData`, `TrampleData`, `TrailData`, `DiscData`, `CableData`, `LevelData`, `ViewData`), with the rules for adding a site in its header. |
| `src/sim/heritage/geom.ts` | Shared figures and helpers data modules may use: `LM` (descent stage), `LM_CONTACTS`, `MESA_FOOT`, `out`, `box4`, `tri3`, `offsetOf`. |
| `src/sim/heritage/site.ts` | `HeritageSite`: frame (offsets to latitude/longitude and back), craters pressed into the ground, levelling, discs, warnings, obstacles, boot prints, trails, views, the info table. Same code for every site. |
| `src/sim/heritage/index.ts` | `SITES` and the questions asked of all of them: `withHeritage` (the physics' ground, used by `landings.ts`), `inHeritageDisc` (rocks kept off), `heritageCaution` / `heritageNear` / `heritageObstacle`, `findView`. |
| `src/sim/apollo11.ts` | Apollo 11's data (`APOLLO11`) and its old single-site names (kept; its tests unchanged). |
| `src/sim/heritage/apollo12.ts`, `apollo14.ts` | The new sites' data, sources in their headers. |
| `src/render/heritage.ts` | `modelBuilders()` by kind (`registerModel` for new kinds; an unknown kind is drawn as a grey block), `siteHardwareJob`, `siteGroundJob` (one disc). |
| `src/render/heritagemodels.ts` | Surveyor 3, ALSEP pieces (central station, RTG, PSE, LSM, SWS, SIDE, CCIG, CPLEE, mortar package, subpallet, geophone flags), MET, erectable S-band antenna, standing flag (matte nylon, about 30% of the light on one face shows through the other: `FLAG_TRANSMIT`, `flagSunFrom`), golf ball. |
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

## Not done

- Wheel ruts of the MET and of the rovers are not drawn as ruts: the tracks are a darker trail (albedo,
  as orbital images show them) with boot prints.
- Prints and trails are drawn only inside the discs; the long walks (Apollo 12 to Sharp crater, Apollo 14
  to Cone crater) are not drawn beyond them.
- Rovers are not kept out (see `docs/rovers.md`).
