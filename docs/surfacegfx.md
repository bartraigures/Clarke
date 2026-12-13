# Surface graphics: a plan

Owner, 2026-12-13: "I want a plan for some procedural generation of much, much better graphics and
artifacts to show in the view when we are on the surface. But not so much it will slow everything
down. You need to be clever about it."

Stages S0 and S1 are built (2026-12-13); see section 14. The rest is still a plan.

## Summary

**What will look different**
- Light like real regolith: the bright opposition surge looking down-sun, a flatter full-Moon look,
  black shadows on airless worlds, glinting ice. Exposure that stops washing out bright ground.
- Ground with things on it at every size: gravel and pebbles a few cm across around your feet (today
  the smallest stone is 30 cm), with their own crisp shadows; then the existing rocks, which are
  also toned and hazed to match the ground.
- Craters that look their age (rims, ejecta, bright rays on young ones, smooth ponded floors),
  dune fields and ripples lined up with the world's wind, frost on cold slopes, layered cliffs, wet
  shores.
- Traces that stay: rover tracks, landing blast zones, dig holes, crash debris. They last for ever on
  airless worlds and fade by wind and weather elsewhere.
- Dust that moves the right way: the plume's dust flying out flat and fast on airless worlds,
  billowing where there is air; rover dust; motes, snow and dust devils on worlds with air. Mars gets
  its dust haze.
- Base surroundings: cables, beacons, survey stakes, crates, a relay mast on the nearest hill. Lights
  pooled on the ground at night. Earthshine (or the light of any nearby planet) on the night side.

**The budget**
- Desktop (M-series Mac, 1440p, `medium`): all of it together adds about **1.2 ms** of GPU time. Today
  the near-ground frame already misses 120 fps at a low sun (about 106 fps, about 9.4 ms). So stage 0
  measures first, and stage 1 wins back about 0.5 ms before anything new is added. `medium` must hold
  **120 fps** at every checkpoint. `high` may cost up to about 2.3 ms more, for close-ups.
- Phone (iPhone): a `phone` tier at **60 fps**, render scale 0.75, about +1.5 ms. New GPU memory is at
  most 6 MB (desktop at most 16 MB), all of it registered in `membudget.ts`.
- The rules that keep it cheap:
  - Nothing is scattered on the CPU per frame. Small things are placed by a hash in the vertex
    shader, around the eye.
  - Particles have no state: each one's position is a formula of time.
  - Heavy work is done when the terrain patch is built and cached, never in every frame.
  - Everything fades out by distance.

## Stages

GPU figures are planning estimates for 1440p until stage 0 replaces them with measurements. "Phone"
means the `phone` tier on an iPhone at render scale 0.75.

| # | Stage | What you see | Desktop GPU (medium / high) | Phone | New memory | Draws |
|---|---|---|---|---|---|---|
| S0 | Measure and tiers | Nothing (GPU timings, layer switches, bench, headless budgets, phone tier) | 0 | 0 | 0 | 0 |
| S1 | Light and tone | Regolith BRDF with opposition surge; rocks toned and hazed; Mars dust haze; luminance-metered exposure; planetshine and ground-bounce fill; 18 rock draws become 3 | +0.2 (net about -0.3 after savings) | +0.3 | 0.1 MB | -15 |
| S2 | Ground context + pebbles | Gravel and pebbles (3-30 cm) by the rocks' own size law, with analytic shadows | +0.25 / +0.35 | +0.3 | 0.2 MB | +2 |
| S3 | Traces | Rover tracks, landing blast zones, dig holes, berms made physical; saved | +0.05 | +0.05 | 2.5 MB | 0 |
| S4 | Craters by age | Rims, ejecta, rays and halos, ponded floors, degraded old craters (physics ground too) | +0.03 | +0.03 | 0.35 MB | 0 |
| S5 | Slopes and ices | Biplanar cliffs, strata, slope streaks, bright fresh slopes, frost by temperature, wet margins, ice glints | +0.15 | +0.2 | 0 | 0 |
| S6 | Dust | Plume ejecta (ballistic or billowing), rover dust, motes and snow in air | +0.1 (0.4 while firing) | +0.15 (0.5) | 0 | +3 |
| S7 | Lighting II | Baked ground AO (ambient only), far-horizon shadows beyond the patch, base light pools at night, landed ships and rovers cast shadows; GTAO on `high` only | +0.15 / +0.9 | +0.1 | 1 MB | +1 |
| S8 | Wind worlds | One wind field from the air data; ripples lined up with it, physical dunes, ventifacts, dust devils and their tracks | +0.1 | +0.1 | 0 | +1 |
| S9 | Base surroundings and wrecks | Cables, beacons, stakes, crates, relay mast, crash debris and impact scars | +0.08 | +0.08 | 0.5 MB | +8 |
| S10 | Workers and governor | No more hitches from patch and rock builds; tier and resolution step down by themselves | CPU only | CPU only | heap +50-80 MB | 0 |
| S11 | More landforms | Lava flows and channels, rilles, scarps, polygonal ice; ground fog in hollows; heat shimmer (`high`) | +0.1 / +0.3 | +0.1 | 0 | 0 |

Total, all stages: desktop `medium` about +1.2 ms GPU, net of S1's savings; `high` about +2.3 ms more.
Phone about +1.5 ms. Each stage is useful on its own. They are ordered by how much you see per
millisecond. S3 comes early because the owner can see the game's own history on the ground.

---

## 1. What exists today (read and measured)

Measured on 2026-12-13 with throwaway Node scripts (since deleted). The patch is built at lat 10.3,
lon 20.7, no sites. Mars here is the photograph world, without its MOLA map.

| Piece | What it does | Size / cost found |
|---|---|---|
| `worldrelief.ts` patch | Nested windows of the physics lattice: 64 cells a level, 6 levels, level 0 has 20 m cells (1.28 km), 41 km across in all; heights ease to the globe at the mask circle | 22,087 vertices. Build (CPU, a generator spread over frames): Moon 0.35 s, Callisto 0.52 s, Ceres 1.0 s, Mercury 1.17 s. Rebuilt about every 640 m of travel |
| `grounddetail.ts` | Globe map × tone × detail: 4 layers of tiles (2048 / 256 / 32 / 4 m) from two premixed half-float atlases; stochastic tiling; 9 ground families; footprint fade; quality low / medium / high | Atlas 5.6 MB. Fetches per pixel: medium about 7.5 typical (11 worst), high 20 (28 worst), low 4. Fully matte (no specular) |
| `groundtone.ts` | 3D value-noise brightness at 6 km, 1.8 km and 550 m on the body-fixed point, on globe and patch alike; lift on thick-air worlds | ALU only |
| `rockfield` (sim + render) | Rocks 0.3-14 m, N(>D) = A (D/0.3)^-2.5, A by material and context (rims ×3.5, slopes ×3.5, plains ×0.4); 6 shapes × 3 LODs = 18 instanced draws + 1 blob draw; lists rebuilt after 8 m of eye travel | Within reach of the eye: Moon about 5,640 rocks (2,859 / 1,639 / 637 / 366 / 125 / 17 by class), Mercury about 3,600, Callisto about 3,840. Filling all cells to 2 km: 150-186 k rocks, 1.2-2.4 s CPU (cached by cell) |
| Shadows | Ship map 2048 R32F; caster map 2048 / 3072 R32F (100-150 m square); terrain ceilings CPU-swept (medium 512² at 8 m + 512² at 84 m) | 16 + 16-36 + 4 MB. 120 fps from altitude, **about 106 fps near the ground at a 4° sun** |
| `groundcover.ts`, `scrub.ts` | Vegetation cover and bushes, haze on the ground | **Thick air only**: Mars (thin) has no haze on its ground |
| `airsky.ts` | Analytic sky from each world's air record | One sphere, about 12 exp per pixel |
| `plume.ts` dust | A flat disc of dust within 30 m of the ground | 1 draw |
| `apollo11.ts` | Site disc at 1 m, boot prints as quads, blast and trodden albedo | Data-driven heritage site |
| Bases | Berms are meshes only | Rovers drive through them (not in `groundFor`) |
| Exposure (`fx.ts`) | `exposureFor(light)`: from the sunlight level, not from what is on screen | Bright ground washes out |
| Fill light | AmbientLight 0.02 + sky light; `FILL` 0.15 in the detail shader | No planetshine, no AO anywhere |
| Height-map bodies | Moon, Mars, Titan maps of 2880 × 1440 (Moon 3.8 km, Mars 7.4 km a sample); fine craters only up to 400 m radius | **Craters of 0.8-7 km are missing from the ground**, though the photograph shows them |
| Tiers | `space.surface.quality` sets detail and shadows | **Phones run `medium` too**: `SMALL_DEVICE` changes only texture caps and memory budget. Pixel ratio up to 2 |
| Timing | `fx.timings`: CPU frame and submit ms | No GPU timing. three r187 has `trackTimestamp` + `resolveTimestampsAsync` (WebGPU timestamp-query, WebGL `EXT_disjoint_timer_query_webgl2`), not wired |
| Compute and workers | None in the game | Everything is on the main thread, as generators |
| Generated worlds | In the nearest 300 stars, landable: desert 61, lava 17, airless 25, ice 2 (e.g. Gliese 268 f, 170 K, 0.48 g; Procyon c, desert, 303 K) | `airClassOf` gives them only `thick` or `none`: **no generated world has thin air**, so none is Mars-like |

Known gaps this plan closes:
- Craters of 100 m to 2 km between the map and the detail tile (S4, plus question Q3).
- Rocks don't take the ground's tone (S1).
- The far globe casts no shadows (S7).
- Mars has no dust haze (S1).
- Auto-exposure washes out bright ground (S1).
- Rovers drive through pad berms (S3).
- The base apron's rover tracks and blast marks were lost (S3).
- No rover tracks or dust (S3, S6).

## 2. Ground rules

### 2.1 Everything from the world's data
Each feature reads a small **ground recipe**, worked out once per body (`sim/surfacerecipe.ts`, pure
and tested). Sol's worlds are data points in it, never special cases. Its inputs:

| Input | From | Drives |
|---|---|---|
| Type, temperature | `worldOf`, `paintedTypeOf` | Families, frost, lava, ice |
| Gravity | `mu / R²` | Crater simple-to-complex size, ejecta reach, dust flight, dune scale |
| Air | `airOf`, `airClassOf`, `skyOf` | Haze, wind, dust lofting, fading of traces, fog |
| Rock type | `mining.ts rockOf` (S, C, M, I) | Rock and pebble albedo and tint, shape habit (blocky M, crumbly C) |
| Surface age | New `surfaceAge(def)` from type, air (erosion), temperature (resurfacing) and the existing crater density | Crater freshness, rays, regolith depth, rock abundance |
| Liquids | `liquid.ts` | Wet margins, shore |
| Star colour | `temperatureColour` | Light colour, and so frost and ice tint |
| Seed | `seedOf(def.id)` | Everything placed |

It is deterministic. The same seed gives the same pebble at the same place on any device, at any
frame rate, whichever way the camera came.

### 2.2 Drawn ground equals physics ground
The patch's level 0 is the physics lattice. That stays true. Where each thing goes:

| Feature size | Goes into | Why |
|---|---|---|
| At least 40 m across and at least 0.5 m of relief (craters, ejecta, dunes, flows, rilles, scarps) | **Physics lattice** (`worldground.ts`, the per-type `at()` and `fineDetail`) | A ship lands on it; the ray-cast tests (`worldground.test.ts`, `moonground.test.ts`) must keep passing |
| Smaller relief (ripples, polygons, ropes, grit, tread marks) | **Normals and albedo only** in the ground shader. Never vertex displacement | Any displacement moves the drawn ground off the physics ground. Small relief gets its silhouette from objects (pebbles) instead |
| Objects 0.3 m and over | **CPU rock field** (`sim/rockfield.ts`), as now | Rovers and hazards query them through `rocksNear` |
| Objects under 0.3 m | **GPU hash scatter** (S2), visual only | Under the touchdown and rover hazard sizes |
| Site features finer than the lattice (berms, the Apollo craters) | **Analytic site terms in `groundFor`** plus their own meshes or site disc | The physics knows them; the patch doesn't have to |

### 2.3 Cost rules
1. **No CPU work per frame for scattering.** Per frame there are only uniforms: the eye's cell, the
   sun and the wind.
2. **Stateless GPU instancing.** Draw N instances of a small mesh. The vertex shader turns
   `instanceIndex` into a cell of a toroidal grid snapped to the eye. It hashes the cell (a PCG hash
   shared by CPU and GPU, as `ringfield.ts` already does) to decide whether anything is there, and
   its size, shape, yaw and tint. Empty or out-of-range cells collapse to a point. This works on WebGPU
   and on the WebGL2 fallback alike, so **no compute shaders are needed** for any core feature.
3. **Stateless particles.** A particle's birth time and velocity come from hashing its index; its
   position is `p0 + v t + ½ g t²`, or the closed-form drag solution where there is air. Nothing is
   stored, nothing is simulated.
4. **Work at patch-build time.** Anything that depends only on the ground is worked out once when
   the patch is built and stored per vertex or in a small texture: ejecta, ponding, hollows, AO,
   rockiness. The patch is already a generator spread over frames. S10 moves it to a worker.
5. **Distance bands with fade bands.** Each layer has a reach and fades out over the last 15% of it
   (as the rocks already do). Nothing pops, and the horizon is the plain globe.
6. **Branch out whole layers.** As `grounddetail.ts` already does, a layer whose fade is zero costs a
   branch, not its fetches.
7. **No per-frame allocations.** Typed arrays are pooled. A test hook checks that `space.memory()`
   stays flat over 10 s near the ground.
8. **Every new texture registers in `membudget.ts`,** with priority from the eye's height over the
   ground. All of them can be evicted, and the layer then simply switches off.

## 3. Terrain shape

| Feature | Where | Generated from | Physics? | Cost |
|---|---|---|---|---|
| Multi-scale craters | `worldground.ts craters()` (exists) | Size law, gravity (`craterDt`), age | Yes (exists) | 0 GPU |
| Rims and ejecta blanket | `craters()`: rim uplift 0.04 D; ejecta thickness 0.14 R (r/R)^-3 out to about 2.5 R, worn down by age | Gravity, age | Yes, for craters of 100 m and over | CPU +15% patch build |
| Central peaks, terraces | `craters()` for D > Dt | Gravity (Dt) | Yes | Small |
| Degradation by age | Depth/D falls from 0.2 (fresh) toward 0.05, rims rounded (a diffusion length from age) | `surfaceAge` | Yes | 0 |
| Rays and bright halos | New per-vertex `context.x` (fresh ejecta albedo) from fresh craters; rays as angular noise round the crater, broken up at metre scale in the shader | Age, airless only (air erodes rays) | No (albedo) | 1 attribute, ALU |
| Ponded floors | `context.y` = crater-floor weight (PointInfo.craterFloor exists). Physics: fine roughness × 0.3 there; shader: fewer pebbles, smoother grit | Airless, small bodies (electrostatic dust ponding, as on Eros) | Yes (roughness) | 0 |
| **Craters of 0.8-7 km on height-map bodies** | Today the gap. Option A: tiled real DEMs (Q3). Option B: extend `fineDetail` craters up to 1 km D (about 1.5 photograph pixels, so barely contradicting the photograph) | Data, or seeds | Yes | CPU +20% patch build |
| Dunes | Per-type `at()` on sand and dust with air: crests across the wind, wavelength 150-600 m, height 5-30 m × an air factor; barchans where sand is short (on rock), transverse dunes where it is plentiful (crater floors, plains) | Wind field (S8), `plain`, air | Yes (wavelength at least 150 m) | CPU +10% patch build |
| Ripples | The ripple layer exists; its axes turn to the wind (one uniform per patch, the wind at the patch centre) | Wind field | No | 0 |
| Lava flows, channels | Lobate flow fronts 5-20 m high (physics); levéed channels; ropy surface exists (basalt family) | Lava type, basalt plains | Fronts yes, surface no | CPU small |
| Rilles | Sinuous channels about 1 km wide and 100 m deep on basalt plains, rare (one per few 100 km) | `plain`, basalt | Yes | CPU small |
| Scarps | Lobate thrust scarps 0.1-1 km high, tens of km long, on contracting airless worlds | Age, size | Yes | CPU small |
| Polygonal ice | The cracks layer as polygons with raised rims and troughs (10-30 m), where ice is under thin air or none, above about 55° latitude | Ice, temperature, latitude | No (normals) | ALU |

**DEMs and the photograph.** On the Moon and Mars the photograph shows the real 1-7 km craters, but
the ground does not have them, so shading and shape disagree close up. Real DEM tiles (Q3) are the
honest fix. Invented craters there would contradict the photograph.

## 4. Surface materials

| Item | How | Cost (desktop / phone) |
|---|---|---|
| **Regolith BRDF** (Hapke-like) | A custom lighting model (subclass three's physical lighting model; direct diffuse only). A Lommel-Seeliger / Lambert blend by family (regolith 0.7 LS: the full Moon looks flat), plus the **opposition surge** B(g) = B0 / (1 + tan(g/2) / h) (regolith B0 1.0, h 0.06; ice 0.5, 0.1; sand 0.6, 0.08; soil and scrub 0.2, 0.2). Renormalised so the tested mean brightness at a 19° sun is unchanged. The same model on globe, patch, rocks and pebbles | 0.03 / 0.05 |
| Triplanar / stochastic | Stochastic tiling exists. On slopes over 35° the 32 m and 4 m layers switch to **biplanar** projection (2 fetches, not triplanar's 3), so cliffs stop stretching; a real branch | +0.05 / +0.07 (steep pixels only) |
| Slope and aspect albedo | From the lattice normal: fresh bright material on slopes over 25° (mass wasting); on dusty worlds with air, dark **slope streaks** stretched downslope (noise in downslope coordinates), set by the air and dust recipe | ALU, 0.02 |
| Strata on cliffs | On slopes over 30°: albedo bands by body-fixed height, layer thickness from a per-world seeded noise warp, contrast by type (desert and sedimentary strong, regolith weak) | ALU, 0.02 |
| Frost and ice | Local temperature ≈ the world's temperature × (cos-latitude insolation and aspect: pole-facing slopes colder)^¼. Frost where it falls below the frost point of the air's volatile (CO₂ about 148 K at Mars pressure, H₂O by pressure, N₂ and CH₄ on cold worlds). On airless worlds at high latitude, ice in crater floors (cold traps) | ALU, 0.02 |
| Wet margins | A darker band (albedo × 0.6), lower roughness, a few metres above the shore (`SHORE_W` exists), widened by the liquid's wave run-up | ALU, 0.01 |
| Ice and liquid specular | The ground is fully matte today, on purpose. Specular only where the family says so: ice roughness 0.25, frost 0.5, wet margin 0.3, liquid as now. The glint only where it is | 0.02 |
| Rock and pebble tint | `rockOf` sets albedo and tint: S grey-brown 0.15-0.25, C dark 0.05-0.08, M metallic grey with a weak specular, I bright bluish | 0 |

## 5. Scattered objects

### 5.1 Pebbles and gravel (S2), the most visible gain
- **The size law carries on below the rocks.** N(>D) = A (D / 0.3)^-2.5 with the same A and the same
  context multipliers as `rockfield.ts`. The rocks stay at 0.3 m and up; pebbles run from 3 to 30 cm.
  On lunar regolith that is about 0.54 /m² over 8 cm and 6.3 /m² over 3 cm.
- **Bands** (eye-centred toroidal grids, cell sized for about one pebble per cell):

| Band | Sizes | Reach (high / medium / phone) | Instances (Moon, high) | Triangles each |
|---|---|---|---|---|
| Gravel | 3-8 cm | 12 m / 8 m / off | about 2,800 | 24 |
| Pebbles | 8-30 cm | 60 m / 40 m / 25 m | about 6,100 | 48 |

  That is about 360 k triangles in 2 draws, about 0.25 ms on high. Instances beyond the reach
  collapse to a point and cost almost nothing.
- **Shape.** One small rock mesh, deformed in the vertex shader per instance: 3 hashed lumps and 2
  plane cuts (`v -= n max(0, v·n - o)`). That gives endless shapes in one draw. The habit comes from
  the rock type (blocky M, crumbly C, rounded where wind or liquid works on it).
- **Seating.** A new **ground context texture (GCT)** holds the patch's level 0 as a 65 × 65 RGBA32F
  texture (heights in the patch frame + rockiness + floor + hollow), built with the patch. The vertex
  shader fetches the 3 lattice corners and interpolates by **the patch's own triangle split**, so a
  pebble sits exactly on the drawn triangles, not on a bilinear approximation. It is sunk 20-40%, and
  tilted half-way to the slope. Pebbles are off inside a heritage site disc (its ground is finer than
  the lattice), or use the disc's own height grid there.
- **Shadows without a shadow map.** The ground shader within 30 m evaluates the same hash for its
  own cell and the cell toward the sun. It tests the sun ray against that pebble's ellipsoid, which
  gives crisp pebble shadows and contact darkening. About 0.1 ms, and no extra pass.
- **Colour.** The ground's own map × tone at the pebble's place × its rock albedo factor, then haze.

### 5.2 Rocks (existing, improved in S1)
- They take the macro tone (`macroNode` on the rock's body-fixed point) and the haze. Today they take
  the untoned map colour.
- 18 draws become 3: the shape index moves into the vertex shader (a shape atlas in one geometry,
  picked by instance attribute). That saves CPU submit time.
- Far rocks (beyond about 600 m) become impostors: an octahedral impostor atlas, 6 shapes × 8 × 8
  views at 64 px (about 1.5 MB). This is optional, for `high`, and only if S0 shows the far LOD is
  costly.

### 5.3 By world (from the recipe)

| Object | Where | How |
|---|---|---|
| Boulder tracks | Below rocks on slopes over 15° at low gravity (Moon, Mercury, small bodies): a chain of dimples uphill of a rock, in the trace map (S3), seeded from the rock field | Trace map, no draw |
| Ventifacts | Worlds with air and wind: the rock shape set takes faceted, fluted shapes facing the wind (shape habit), more on rock than on sand | 0 |
| Ice blocks | Ice family: the rock material as bright, slightly translucent ice (wrap lighting), angular | 0 |
| Salt crusts | Desert basins (crater floors on worlds that once had liquid: a recipe flag): a bright polygonal crust as a family in the detail mix | ALU |

## 6. Artifacts: human traces

### 6.1 The trace ledger and trace map (S3)
- **Ledger** (`sim/traces.ts`, pure, saved in a new section `traces`). Per body it keeps:
  - rover tracks: one polyline per wheel pair, sampled every 1 m and decimated to 2 m where it runs
    straight;
  - landing and lift-off blast zones: centre, radius, strength, time;
  - dig holes (from `mining.ts`);
  - crash sites: position, energy, heading;
  - foot traffic round bases (a seeded density only, no stored points).
- **Blast zones are generic.** They use `apollo11.ts`'s blast model, generalised: the radius scales
  with thrust and gravity, and drops sharply with air pressure. Every touchdown and lift-off off a pad
  adds one. Pads keep their permanent blast aprons. The base apron's lost tracks and blast marks come
  back from the same ledger, seeded per base.
- **Fading follows the world's physics:**
  - airless: never (gardening takes millions of years);
  - air worlds: e-folding time from the air's density and the dust's lifting threshold. Mars: years.
    Thick-air sand (Titan, Earth deserts): weeks. Vegetated ground: days.
  - Game time counts, so warp ages them.
- **Trace map.** A toroidal RGBA8 texture round the eye, 1024² at 25 cm (256 m), plus 512² at 2 m
  (1 km) for seeing from height. That is 4.5 MB, or 2.5 MB with the coarse map in RG8. The channels
  are albedo change (signed), groove depth, groove direction and age. It is rasterised from the
  ledger only for new ground as the eye moves, in strips (about 1 ms, spread over frames). The ground
  shader does 1 fetch within 300 m (2 in the blend band) and makes tread normals procedurally from
  the direction channel. About 0.05 ms.
- **Save size.** Polylines are delta-coded as int16 decimetres, about 4 bytes a point: 30 km of
  tracks is about 60 KB. The cap is 200 KB a save (Q4).

### 6.2 Berms and pads (S3)
Pad berms become **analytic site terms in `groundFor`**: a ring profile with its gap toward the base.
Rovers and landings then meet them, and the base mesh draws them as now. A test checks that the
berm's drawn mesh and `groundFor` agree within 5 cm along radial cuts.

### 6.3 Base surroundings (S9)
Everything is placed from the base's layout seed (`padLayout`, `baseworks.ts`), instanced, and shares
`structkit.ts` materials. About 8 draws, about 20 k triangles, drawn only within 1.5 km of a base:
- cable runs from works to pads, lying on the ground (sagging between stakes);
- approach beacons along each pad's axis (with blinking `fx.ts` glows);
- survey stakes on a 25 m grid out to 300 m;
- crates, pallets and spent tanks by the works;
- a relay mast on the **highest lattice point within 2 km** (a search over the patch's data);
- sample holes from `mining.ts`;
- foot-traffic albedo near doors (trace map).
- Older bases (`frontierDev`) get more clutter and more blast overlap.
- Heritage sites stay hand-researched data (the `apollo11.ts` pattern). The site disc, prints and
  blast parts are generalised into a `HeritageSite` record, so further sites (`docs/eastereggs.md`)
  need data, not new code.

### 6.4 Wrecks (S9)
Only from real game events:
- fleet wrecks (`fleetwreck`);
- the pinnace torn off the cradle;
- hand landings over 6 m/s;
- crashed rovers.

What a crash leaves (visual only, Q5):
- a debris field thrown ballistically from the impact velocity (fragments from the class's parts,
  seeded by the crash);
- at high energy, a small impact crater with a pi-scaling diameter and dark ejecta (trace map);
- a scorch ring where tanks burned, but only where there is an oxidiser: not on airless worlds.

## 7. Air near the ground

| Item | When | How | Cost |
|---|---|---|---|
| **Mars dust haze** | Any world whose haze extinction over the patch's radius is over 2%, whatever `airClassOf` says | Turn on `hazeNodes` for thin-air materials (built only for those, so airless shaders are unchanged) | 0.05 |
| Ground fog in hollows | Thick air with a condensable (water, methane), near dawn, when the local temperature falls toward the dew point | Analytic height-fog integral below the hollow depth (GCT `hollow` channel: height under the local 400 m mean); fades with sun height | 0.1 (S11) |
| Heat shimmer | Thick air, ground well over the air temperature (hot deserts and lava, sun high) | A post pass at half resolution: refraction offset by scrolling noise, masked to near the horizon | 0.2, `high` only (S11) |
| Motes and snow | Worlds with air: dust (Mars), snow (by frost rule), haze particles (Titan) | Stateless points in an eye-centred wrap-around box, 8-20 k. Velocity = wind + settling speed (Stokes, from gravity and air density); lit by sun and sky | 0.1 |
| Dust devils | Thin or thick dry air, sun over 30°, warm ground (a convective index from insolation and air density) | 3-6 far vertical columns (noise billboards), moving with the wind. Each leaves a dark wandering track in the trace map (Mars) | 0.05-0.1 (S8) |
| **Plume dust** | Any landing or lift-off within about 50 m of the ground | Stateless particles: ejection speed from the plume's pressure on the ground, at 1-3° elevation. **Airless: straight ballistic sheets** that fly hundreds of metres to kilometres (as filmed on the Moon). **With air: billowing**, closed-form drag decay and buoyant rise. The sheet keeps the flat disc as its nearest band | 0.2-0.4 while firing |
| Rover dust | A rover moving on dust or regolith | The same particle system: rooster tails from the wheel contacts (a uniform array of 6-12 emitters) | 0.05 |

## 8. Lighting

| Item | How | Cost |
|---|---|---|
| Far-horizon shadows | A third terrain-shadow grid of 256² at 1 km (256 km) from the coarse field or height map round the patch, swept by the existing `sweepCeilings`. The globe's material samples it inside its square (1 fetch), so mountains 100 km off shade the plain and the far globe at a low sun | CPU 5-10 ms spread over frames; GPU 0.03; 0.5 MB |
| Shadows of landed ships and rovers | Add rovers, landed fleet ships and promoted NPC ships at the base to the caster map. Stretch its up-sun reach at low sun (as now) | +0.1 |
| Ship shadow | Already fitted round her (6 cm texels). A second cascade only if S0 shows her far shadow tip too soft | (0.1 if needed) |
| AO, baked | At patch build: a horizon over 8 directions per lattice vertex (CPU about +10%) into `context.z`. **It multiplies only the ambient and fill light**: on airless worlds direct sunlight is nearly everything, so AO there is a fill effect only (physically right, and cheap) | 0.01 |
| AO, screen space | GTAO at half resolution, `high` only, ambient term only | 0.6-0.9 |
| Planetshine and earthshine | One extra directional light from the brightest nearby body: E = albedo × phase function × solid angle × sunlight there, coloured by that body's albedo colour. On the Moon's night side full Earthshine is about 0.1-0.2 lux against about 130,000 lux of sunlight (a millionth); exposure adapts up to its gain limit, so it reads as a faint grey moonlit ground, not day | 0.03 |
| Ground bounce | `FILL` (0.15) becomes physical: the albedo of the ground round about × sunlight × a hemisphere factor. Larger in bright ice basins | 0 |
| Night | Starlight plus airglow (air worlds) as a tiny floor; the sky's own light where there is air | 0 |
| Base lights at night | Up to 8 floodlight pools per base as analytic spot cones in the ground and rock shaders (a uniform array, branched off beyond the base's radius); flood masts' glows exist | 0.1 at a base at night |
| **Exposure** | Metered from the scene: the average log luminance of a 1/16 resolution reduction of the HDR buffer, blended with today's light-level prior; clamped so bright ground no longer washes and night ground is not lifted into day | 0.05 |

## 9. Being clever about cost

### 9.1 Frame budget

| | Desktop `medium` | Desktop `high` | Phone |
|---|---|---|---|
| Target | 120 fps (8.3 ms) | 90-120 fps | 60 fps (16.7 ms) at render scale 0.75 |
| Surface GPU total (terrain, detail, rocks, pebbles, shadows, traces, particles, haze) | at most 3.0 ms | at most 5.0 ms | at most 6.0 ms |
| Main-thread CPU, average / worst frame | 1.0 / 4 ms | 1.0 / 4 ms | 2.0 / 6 ms |
| New GPU memory (this plan) | at most 12 MB | at most 16 MB | at most 6 MB |
| Draws added | at most 10 | at most 14 | at most 8 |

Planning rules of thumb, to be replaced by S0's numbers. At 1440p, with ground covering about 60% of
the screen:
- 1 texture fetch on every ground pixel costs about 0.03 ms;
- a 3-octave value noise costs about 0.04 ms;
- 100 k small instanced triangles cost about 0.05 ms.

A phone costs about 2-3 times the desktop figure after the lower resolution.

### 9.2 Tiers

| Tier | Who | Detail | Shadows | Pebbles | Particles | GTAO | Far horizon |
|---|---|---|---|---|---|---|---|
| `phone` (new) | `SMALL_DEVICE` default | low + 1 shadow layer | ship 1024, terrain low, casters off | pebbles 25 m only | 1/3 counts | off | off |
| `low` | slow desktops | low | as today | off | 1/3 | off | off |
| `medium` | desktop default | medium | as today | both bands, short | full | off | on |
| `high` | close-ups, screenshots | high | as today | both bands, long | full | on | on |

- `space.surface.quality` sets every layer from one table (`render/surfacebudget.ts`).
- **The governor:** if the GPU frame time runs over the tier's target for 3 s, it steps down render
  scale first (to 0.8), then the tier. It steps back up after 10 s with headroom. A HUD note shows
  when it steps.

### 9.3 Generation off the frame
- **Workers (S10).** `latticePatchJob`, the rock field's cells, terrain-shadow rasterising and
  sweeping, GCT and AO baking, and trace rasterising are all DOM-free already. They move to one module
  worker and return transferable typed arrays.
  - Determinism: the same code and float64 give identical bytes. A test compares worker output with
    main-thread output.
  - The worker holds its own copy of the world caches (Q6).
- **WebGPU compute: not needed.** Everything above runs in vertex and fragment shaders, so the WebGL2
  fallback (which iPhones may use) gets the same picture. Compute is an optional speed-up later
  (e.g. horizon sweeps), with the worker as the fallback.
- **Caching per cell.** Rock cells exist. Trace strips are cached by 64 m cell. GCT and context
  attributes live with the patch.
- **Amortised.** A frame job budget: one scheduler hands each generator a slice (2 ms desktop, 3 ms
  phone) by priority (the patch under the ship first). This replaces each module's own "a few ms a
  frame".

### 9.4 Measuring (S0) and catching regressions
- **GPU timings.** Turn on `trackTimestamp` and read `resolveTimestampsAsync('render')` every 30
  frames. Add `space.fx.timings.gpuMs`. Where the device has no timer query (likely Safari), the
  field is null and frame time is used.
- **Layer switches.** `space.surface.layers({ pebbles, traces, particles, ao, horizon, ... })`.
- **Bench.** `space.surface.bench()` runs a canned list of scenes (world, site, eye, sun). For each, it
  settles for 2 s, then measures 3 s with every layer on, then switches each layer off in turn
  (A/B). It reports a table of ms per layer and keeps the last run in localStorage
  (`space.bench.last`) to compare against. Each run takes about 40 s, inside the 45 s browser-script
  limit.
- **Headless budgets** (`render/surfacebudget.test.ts`, no GPU). At three reference grounds (lunar
  regolith, Mars dust, an icy plain) and three eye heights (1.7 m, 30 m, 300 m), per tier, it checks:
  - instance counts per band (from the same hash run on the CPU);
  - triangles and draws;
  - texture bytes;
  - fetches per pixel, worst and typical (extending `FETCHES`);
  - loose CPU ceilings for builds (3× margin, since Node timings are noisy).

  A change that adds a fetch or doubles a band fails the test until the table is raised on purpose.
- **Shader fingerprints.** The airless-shader fingerprint test stays. Each stage states which
  fingerprints it changes.

## 10. Stages in detail: what to build, what to check

Eye placement: `space.surface.eye(height, east, north)` (metres from the ship), `eye(null)` to
leave.

Worlds and places:
- **Moon:** Midbay Hard (`space.surface.landAtPad()`); low sun by warping time to
  the wanted sun height (`space.apollo.daylight(4)` does this at Tranquility Base).
- **Mars:** Fairlead Strand.
- **Titan:** Foreshore Staithe (Lighter).
- **Earth:** Holdfast Landing (Lighter).
- **A generated icy world:** Gliese 268 f (`space.surface.system('Gliese 268')`; its id is in
  `space.listDestinations()`).
- **A generated desert world:** Procyon c.

Afterwards, move the tab away. Every check reads `space.fx.timings` (and `gpuMs` after S0) and runs
`space.surface.bench()`.

**S0 Measure and tiers.** Wire the timestamps, layer switches, bench, budget table and tests; add
the `phone` tier and the governor (render scale only at first). Check: bench on the Moon at 1.7 m,
30 m and 300 m at a 4° and a 40° sun. **Find where the present 1.1 ms near-ground cost goes**
(terrain-shadow fetches, caster PCF, rock draws). Expected: no visual change; a baseline table in this
doc.

**S1 Light and tone.** Regolith BRDF and surge; rocks toned and hazed; Mars haze (thin air);
metered exposure; planetshine and bounce fill; rock draws 18 → 3.
- Check: Moon at `eye(1.7, 0, -20)` looking down-sun at a 30° sun: a bright halo round the eye's
  shadow, and the ground as bright as before averaged over the view.
- Check: Moon at night near Earth's sub-point: Earthshine shows the ground faintly.
- Check: Mars at `eye(30, 0, -100)`: the far ground salmon-hazed; rocks the same colour family as the
  ground round them.
- Check: a 40° Moon sun at `eye(300, 0, -1500)`: no wash-out.
- Expected: medium fps the same or better than S0's baseline.

**S2 Ground context and pebbles.**
- Check: Moon at `eye(1.7, 3, 0)` and `eye(0.5, 1, 0)`: gravel and pebbles to the horizon of the
  bands, no popping walking 50 m, pebbles sitting on (not in or over) the ground. `space.surface.grey(true)`
  to judge shape and shadow alone.
- Check: Mars, and the icy world (bright angular ice chips).
- Check: Earth base: few pebbles under scrub.
- Expected: medium -0.25 ms (about -3 fps at 120); phone at 60.

**S3 Traces.**
- Check: drive the light rover 300 m on the Moon (`space.rover.drive`), then `eye(20, ...)` over the
  tracks.
- Check: land off-pad on Ceres: a blast zone ring at the landing point. Lift off and land 2 km away:
  both remain.
- Check: Mars: tracks fade over warped years.
- Check: drive into a berm: the rover climbs it, no longer drives through.
- Check: save, reload: all still there.
- Expected: about -0.05 ms.

**S4 Craters by age.**
- Check: Mercury (old, saturated) against a generated desert world (younger).
- Check: a fresh crater's rays from `eye(800, 0, -3000)`.
- Check: ponded floors on Ceres.
- Check: the Moon's 1-7 km craters (with DEM tiles if Q3 says yes): shading and shape agree near
  Midbay Hard at a 6° sun.
- Expected: no fps change; patch build up to +40% CPU.
- Tests: ray-cast agreement, sites unmoved.

**S5 Slopes and ices.**
- Check: Mars canyon wall (strata, streaks) at `eye(200, ...)`.
- Check: the icy world at a 10° sun: glints, frost on pole-facing slopes.
- Check: Titan shore: wet margin.
- Check: a cliff with no stretched texture.
- Expected: about -0.15 ms.

**S6 Dust.**
- Check: the Packet's hand landing on the Moon from 50 m: a flat dust sheet shooting out to hundreds
  of metres, clearing at touchdown.
- Check: the same on Mars: a billowing cloud that drifts with the wind.
- Check: rover at full speed: rooster tails.
- Check: snow or motes on Titan and Mars.
- Expected: -0.4 ms while firing, otherwise about -0.1.

**S7 Lighting II.**
- Check: Moon at a 3° sun: far ridges throw shadows across the plain beyond the patch.
- Check: AO in hollows on Earth and Titan.
- Check: a base at night: light pools.
- Check: a landed NPC ship's shadow at a base.
- Expected: medium -0.15 ms; high with GTAO about -0.9.

**S8 Wind worlds.**
- Check: Mars: ripples and dunes lined up, slip faces downwind, dust devils in the afternoon, their
  tracks the next day.
- Check: Titan's sand seas (linear dunes along the wind).
- Expected: about -0.1 ms.

**S9 Base surroundings and wrecks.**
- Check: around Midbay Hard and a generated base at `eye(1.7, ...)` and `eye(100, ...)`: cables,
  stakes, the mast on a hill.
- Check: crash a pinnace: debris field and scar, saved.
- Expected: about -0.08 ms near bases, 0 elsewhere.

**S10 Workers and governor.**
- Check: fly low at 1 km/s over Mercury: no hitches every 640 m (CPU worst frame under 4 ms).
- Check: phone heap stays under its cap.
- Check: the governor steps down and back up under an artificial load.

**S11 More landforms.**
- Check: the lava world (Toliman c): flow fronts.
- Check: Moon-like basalt plains: a rille.
- Check: Mercury: scarps.
- Check: the icy world: polygons.
- Check: Earth at dawn: fog in hollows.
- Check: a hot desert at noon: shimmer (`high`).

## 11. Risks

- **Already over budget near the ground at a low sun** (106 fps). If S0 finds the cost cannot be won
  back, `medium` gets a cheaper terrain-shadow tap set, and new layers wait.
- **Physics drift.** Every terrain change runs the ray-cast tests and the site-unmoved tests. Visual
  layers never move the drawn ground.
- **Exposure and BRDF together change every screenshot.** Land S1's pieces one at a time, with
  before and after grabs to the owner.
- **WebGL2 fallback.** `instanceIndex` and vertex texture fetch are fine. RGBA32F vertex fetch is
  fine on WebGL2. Check in Safari with WebGPU off.
- **Phone memory.** Every new texture is evictable. A worker's heap copy (S10) is the largest risk.
- **Save size** (traces). Capped, decimated.

## 12. Questions for the owner (only those that change the build)

**Owner's answers (2026-12-13):**
- Q1: yes. Desktop default `medium`, holding 120 fps; `high` for close-ups; the governor on.
- Q2: yes. A `phone` tier (60 fps, render scale 0.75) as the default on iPhone (`SMALL_DEVICE`: phones and tablets).
- Q7: yes. Generated worlds get a thin air by rule, as a separate small change before S8 (not yet done).
- Q3: yes, real LOLA (Moon) and MOLA (Mars) elevation tiles. The owner will handle the download himself later, with
  exact files: agents fetch nothing.
- Q5: yes. Pebbles, clutter and debris are visual only; berms become solid.
- Q4: yes. Traces last for ever on airless worlds, fade by the world's weather elsewhere.
- Not yet answered: Q6 (workers), Q8 (opposition surge on the globes too). S1 put the regolith model on the landable
  airless and thin-air globes as well (as recommended), because a Lambert globe beyond a regolith patch shows a
  brightness step at the patch's rim; `space.surface.layers({ surge: false })` puts Lambert back everywhere to compare.


- **Q1. Desktop default tier.**
  - Choice: should `medium` be the default and hold 120 fps everywhere, with `high` for close-ups
    (allowed down to about 90-100 fps)?
  - *Recommended:* yes, with the governor on.
- **Q2. Phones.**
  - Choice: a `phone` tier at 60 fps and render scale 0.75 as the default on iPhone?
  - *Recommended:* yes. Today phones run desktop `medium`.
- **Q3. Real elevation tiles for the Moon and Mars.** These fill the missing 1-7 km craters so the
  photograph and the ground agree.
  - The sources are public domain: LOLA / SLDEM2015 for the Moon and MOLA MEGDR for Mars, from
    NASA's Planetary Data System.
  - *Recommended:* 32 pixels/degree global as 16-bit tiles fetched near the eye (Moon 0.95 km, Mars
    1.85 km; about 130 MB raw each, roughly half that compressed). Add 256 pixels/degree regional
    tiles about 200 km round each base and heritage site (a few MB each).
  - This needs your permission to download, and adds to the size of the Pages site (466 MB of
    `public/` today).
  - Without it, invented craters stop at about 1 km.
- **Q4. How long traces last.**
  - Choice: forever on airless worlds, faded by the world's own weather elsewhere, a 200 KB cap a
    save (older far tracks thinned first)?
  - *Recommended:* yes.
- **Q5. Visual-only small things.**
  - Choice: pebbles under 30 cm, base clutter and crash debris do not affect landings or rovers;
    berms become solid.
  - *Recommended:* yes.
- **Q6. Workers.** A worker copies the ground code and caches, about 50-80 MB more heap.
  - *Recommended:* use it on desktop and phone if S10's measurement shows the phone under its cap;
    otherwise keep generators on phones.
- **Q7. Generated worlds never get thin air** (`airClassOf` gives only thick or none). So Mars-like
  dust skies, dunes, slope streaks and dust devils appear only in Sol (Mars, Titan, Earth, Pluto,
  Triton).
  - *Recommended:* give generated worlds a thin air by rule (escape velocity, temperature, age), as a
    separate small change before S8.
- **Q8. Opposition surge on the globes too.** The full Moon from orbit becomes flatter and brighter
  near zero phase.
  - *Recommended:* yes, on globe and ground alike, so the hand-over at the patch rim stays invisible.

## 13. Concept-render prompts (target looks)

For `tools/concept.mjs` (uses the owner's OpenAI credit; not run yet).

1. `surface-regolith-lowsun`: "Photograph from a camera 1.7 metres above the ground on an airless
   grey world, sun 6 degrees above the horizon behind the camera, black sky with no stars visible.
   Fine regolith with scattered gravel and pebbles a few centimetres across, each with a long sharp
   black shadow, larger angular boulders further off, a degraded crater rim 300 metres away. In the
   middle distance a 112 metre tail-sitting cargo lander with white thermal paint and foil-wrapped
   legs; a ring of brighter blown-clean ground around it, and the double wheel tracks of a six-wheeled
   rover curving away. Bright glow around the shadow of the camera itself (opposition surge).
   Realistic engineering hardware, documentary photograph, no text, no logos."
2. `surface-dust-world`: "Photograph from a low hill on a cold thin-air desert world at mid-afternoon,
   butterscotch sky fading to pale near the horizon, the distant ground softened by dust haze. A
   field of dark sand dunes with sharp crests all facing the same way, wind ripples on their backs;
   wind-fluted rocks with smooth facets; dark streaks running down a canyon wall with fine layered
   strata; a thin dust devil far off, its dark wandering track on the plain. Small instrument mast
   and survey stakes in the foreground. Realistic, documentary, natural colour, no text, no logos."
3. `surface-ice-night`: "Photograph of an icy airless moon's plain at the edge of night, lit only by
   a huge banded gas giant half-full in the sky, cold blue-white light. Polygonal fractured ice
   ground with raised crack rims, bright frost in the shadowed sides of ridges, angular ice blocks
   glinting. A small surface base far off: a pad with a blast berm, floodlight pools on the ice,
   blinking red beacons, cables lying across the ground. Long exposure look, realistic engineering,
   no text, no logos."

## 14. Built

### S0 Measure and tiers (2026-12-13)

- **GPU timings.** The renderer is made with `trackTimestamp: true`. `space.fx.timings.gpuMs` is the GPU time of a
  whole frame (every pass: shadow maps, scene, bloom, output), resolved every 10 frames and smoothed; `gpuLast` the
  latest unsmoothed. `null` where the device has no timer queries (WebGPU `timestamp-query`, WebGL2
  `EXT_disjoint_timer_query_webgl2`; Chrome quantises to 0.1 ms).
- **Tiers** (`render/surfacebudget.ts TIERS`): `phone` (detail `phone` = low plus 2-tap shadows in the 32 m layer;
  ship map 1024; terrain low; no casters' map; 60 fps; render scale 0.75), `low`, `medium` (desktop default, 120 fps),
  `high` (90 fps). `space.surface.quality(tier)` sets detail, ship, terrain and caster shadows and the render scale from
  the table; no argument returns the tier. Phones and tablets (`SMALL_DEVICE`) start on `phone`.
- **Governor** (`FrameGovernor`): over the tier's frame time for 3 s near the ground (GPU time over 92% of it; without
  timer queries the frame time over 1.15 times the larger of the target and the display's own interval), the render
  scale steps down a rung (1, 0.9, 0.8 of the tier's); back up after 10 s of headroom (a failed step up waits twice as
  long next time). A HUD note says when it steps. `space.surface.governor(false)` stops it (kept in localStorage).
  Render scale only (tiers stay the player's choice).
- **Layer switches**: `space.surface.layers({ detail, rocks, blobs, shipShadow, terrainShadows, casters, scrub, haze,
  macro, bloom })`, none saved.
- **Bench**: `await space.surface.bench({ views: [{ height, east, north }], layers, settle, measure })` measures with
  every layer on, then each layer off in turn, at each view (default: the eye in use, else 1.7 m, 20 m south of the
  ship): a table (also `console.table`) of median frame ms, fps, p95, GPU ms, CPU submit ms and each layer's cost (GPU
  ms saved where measured, else frame ms). About 2.5 s a layer, about 30 s for one view. The last run is kept in
  localStorage (`space.bench.last`) and returned as `previous`.
- **Sun**: `space.surface.sun()` (elevation at her point, deg) and `space.surface.daylight(deg, rising = true)` (move
  time on, landed, to that sun on any body).
- **Headless budgets** (`render/surfacebudget.test.ts`): per tier, fetches per ground pixel (`FETCHES`), draws (patch
  plus rock layer meshes), texture bytes (detail atlases, ship map, terrain grids, casters' map: phone and low 10.8 MB,
  medium 43.3 MB, high 70.6 MB), expected rock instances by the size law at three grounds and three eye heights against
  each level of detail's capacity; the governor; the bench's arithmetic.
- **Fingerprints**: the airless ones are unchanged; `phone` ones added.

**Browser checks for S0** (dev server 5183; Moon, Midbay Hard: `space.surface.landAtPad()` from lunar orbit, then wait
for touchdown):
1. `space.fx.timings` shows `gpuMs` a number on Chrome/WebGPU (null in Safari). Expect medium near the ground about 8-9 ms
   at a low sun.
2. `space.surface.daylight(4)` then `await space.surface.bench({ views: [{ height: 1.7, north: -20 }] })`; repeat with
   `{ height: 30, north: -100 }` and `{ height: 300, north: -1500 }`; then `space.surface.daylight(40)` and the three
   again. Paste the six tables into the baseline below. The question to answer: where the 1.1 ms near the ground goes
   (`terrainShadows`, `casters`, `rocks`, `blobs`).
3. `space.surface.quality('phone')`: the picture softer (render scale 0.75), no rock shadows from the casters' map;
   `space.surface.quality('medium')` back. Expect no other visual change anywhere.
4. Governor: `space.surface.quality('high')` then `space.fx.set({ bloomWidth: 2560 })` near the ground at a low sun; if the
   GPU cannot hold 90 fps a HUD note within about 3 s, `space.surface.governor()` shows `rung` 1. Undo with
   `space.fx.reset()` and `space.surface.quality('medium')`.

**Baseline** (to be filled from the browser runs above):

| View | Sun | All on: frame ms / GPU ms | detail | rocks | blobs | shipShadow | terrainShadows | casters | macro | bloom |
|---|---|---|---|---|---|---|---|---|---|---|
| 1.7 m | 4° | | | | | | | | | |
| 30 m | 4° | | | | | | | | | |
| 300 m | 4° | | | | | | | | | |
| 1.7 m | 40° | | | | | | | | | |
| 30 m | 40° | | | | | | | | | |
| 300 m | 40° | | | | | | | | | |

### S1 Light and tone (2026-12-13)

- **Regolith reflection** (`render/lightmath.ts` arithmetic, tested; `render/regolith.ts` in the shaders): a lighting
  model replacing three's direct diffuse term by Lambert times
  `[(1 - w) + w min(2.5, c / (mu0 + mu))] (1 + B0 / (1 + tan(g/2) / h)) / K`: a Lommel-Seeliger share and the opposition
  surge, figures by ground family (`PHOTOMETRY`: regolith w 0.7, B0 1.0, h 0.06; ice 0.3/0.5/0.1; dust 0.6/0.6/0.08; soil
  0.2/0.2/0.2 ...), c and K normalised so the share and the whole factor each average 1 over every view of level ground
  at a 19° sun. Indirect light untouched; no specular. On: the patch (every world without a ground cover), the rocks,
  and the globes of the same worlds (so the rim agrees). Covered (thick-air) ground keeps the plain model (its seas need
  the specular). Relative to Lambert, averaged over views: about x1.3 at a 4° sun, x0.7 at 70° (the Lommel-Seeliger
  share); the metered exposure takes up the rest. Layer `surge`.
- **Rocks: 18 draws became 3** (one InstancedMesh a level of detail, plus the contact shadows). Every shape at every
  level lives in one RGBA32F atlas (960 x 18 texels, 276 kB): row = shape + 6 x level, a texel a vertex (xyz + hollow
  darkening). The row rides in each instance matrix's unused element 3 (fourth row of the first column); the material's
  vertex stage (`withRockShapes`) reads it, fetches the vertex and places it by the matrix (three's own instancing
  replaced). Flat shaded. The casters' map copies the matrices, so its stand-ins draw the same shapes
  (`castershadows.ts rockDepth`). Checked headless: WGSL `textureLoad` and GLSL `texelFetch` from `vertex_index` /
  `gl_VertexID`.
- **Rocks toned and hazed like the ground**: each rock's broad tone (`groundtone.ts macroAt` at its body-fixed point,
  once a rock) rides in `rockInfo.w` and goes through `toneColour`, exactly as the ground under it; hazed wherever the
  ground is (`hazeNodes`); light bounced onto their flanks and undersides from the sunlit ground (map albedo x
  `BOUNCE_VIEW` x the share of the facet's view below its horizon x the sunlight on level ground).
- **Thin-air haze** (`groundcover.ts hazedGround`): any world whose air's haze (Rayleigh plus aerosol at the ground,
  from its air record via `skyOf`) takes out over 2% of the light over 18 km is drawn hazed, cover or not: patch (own
  material `+haze`), rocks (own material), globe (`globeHaze`). Mars yes (its dust: visibility about 85 km); Moon,
  Ceres, Mercury, Callisto, Europa no (shaders untouched by it). Layer `haze`.
- **Ground bounce**: the patch's fill on shaded detail is the local albedo x 0.85 (clamped 0.03-0.5) instead of the
  constant 0.15 (`grounddetail.ts BOUNCE`, `lightmath.ts bounceFill`). Layer `bounce` (patch and rocks).
- **Planetshine** (`main.ts updatePlanetshine`): one DirectionalLight always in the scene (intensity 0 when unused),
  from the brightest of the ship's world's parent and its moons: E = E_sun (2A/3) Phi(alpha) (R/d)^2, A from type and
  air (`bondAlbedo`: Moon 0.12, Earth 0.3, Venus 0.75, icy airless 0.55, giants 0.34), hidden as it sets behind her
  world's limb, coloured by the world's colour. Full Earth on the Moon: about 5e-5 of the sunlight (the plan's
  0.1-0.2 lux was low by about 50). Layer `planetshine`.
- **Exposure** (`fx.ts`, `fxmath.ts meteredExposure`, `nightGain`): near the ground by day the HDR scene is reduced to
  64 x 36 (4 x 4 taps a texel: mean log luminance of lit pixels, lit count) every 8 frames and read back
  asynchronously; the light-level prior is corrected toward a key of 0.09 by (key / shown)^0.6, clamped 0.5-1.2, only
  with a quarter or more of the screen lit (black sky and space do not count). By night on airless ground (sun under
  the patch's horizon, no air drawn) the exposure opens for planetshine: 0.1 / share, at most `space.fx.nightCap`
  (3,000); under full Earthshine about 2,000; with no world in the sky nothing. The ambient light (0.02), the stars and
  the bloom are scaled back by that opening, so only the planetshine-lit ground shows. `space.fx.metered` shows the
  reading. Layer `meter` (or `space.fx.meter = false`).
- **Fingerprints changed on purpose**: every airless ground shader (regolith model, bounce) and the rocks' (atlas,
  tone, regolith, bounce). Mars now builds its own hazed shader (the test says so).
- **Budgets**: draws per tier lowered from 20 to 6 (patch 1, rocks 3, contact shadows 1).

**Browser checks for S1** (compare each with the layer off: `space.surface.layers({ surge: false })` etc.; GPU and fps
from `space.fx.timings`; `space.surface.bench()` as in S0, its rows now include `surge`, `bounce`, `planetshine`,
`meter`):
1. Rocks still drawn, shapes varied, nothing at the origin or stretched: Moon, Midbay Hard, `space.surface.eye(1.7, 0,
   -20)` at a 30° sun (`space.surface.daylight(30)`); `space.surface.ground().rocks` shows `drawCalls` up to 3 (was up
   to 18). Their shadows in the casters' map the same shapes (`space.shadows.casters()` at a 4° sun). If rocks vanish or
   sit at the patch centre, the instance-matrix row read has failed: say so and set `space.surface.layers({ rocks:
   false })`.
2. Surge: same place, turn the camera to look straight down-sun (away from the sun): a bright halo round the eye's own
   antisolar point, about 10-20° wide; with `surge: false` it goes. The ground averaged over the view about as bright
   as before (the meter brings it there).
3. Wash-out: Moon at a 40° sun, `space.surface.eye(300, 0, -1500)`: ground not blown out; `space.fx.metered` shows
   `lit` about 0.5+ and the exposure under 1. Compare `meter: false`.
4. Earthshine: Moon, a landing site on the near side at night (e.g. Midbay Hard, `space.surface.daylight(-5, false)`
   for just after sunset): the ground a faint grey lit from Earth's direction; `space.fx.metered.nightExtra` about
   1,000-3,000. Earth's disc will be blown out white (as in real Earthshine photographs); if that or the bloom looks
   bad, lower `space.fx.nightCap` (e.g. 300). With `planetshine: false` the ground black and the stars as usual.
5. Mars, Fairlead Strand, `space.surface.eye(30, 0, -100)`: the far ground salmon-hazed (was crisp); the rocks the
   ground's colour family; `haze: false` to compare.
6. Rocks toned: Moon from `eye(30, 0, -100)`: rocks on a darker patch of ground darker, on a bright one brighter (with
   `macro: false` both flat).
7. The full Moon seen from Earth orbit (`space.surface.toOrbit('earth', 400)`, look at the Moon near full): flatter,
   limb nearly as bright as the centre, brighter near full phase (Q8). `surge: false` to compare.
8. fps: medium at least S0's baseline near the ground (the draws saved should give back some CPU submit time; the
   meter costs about 0.05 ms).

### S1 fixes after the first browser look (2026-12-13)

Seen at Tranquility Base at a 30° sun: sunlit regolith near-black, `space.fx.metered` = {meanLog 0, lit 0.53}; GPU
36-50 ms at 120 fps; at Apophis "pulls 0.00 g, too much for the landing autopilot".

- **The meter read nothing**: a node material's lit output is clamped at 0 (three NodeMaterial: `max(0)` before the
  output), so every negative log (any luminance under 1, i.e. all of it) came back 0. Now the reduction writes its own
  `outputNode` (no lighting, no clamp) and stores the logs above a floor (never negative). The floor is a tenth of the
  key's level at the day's base exposure, so only sunlit pixels count (shadows and black sky do not).
  `space.fx.metered` now has `meanL` (geometric mean scene luminance of the sunlit pixels, before exposure), `shownL`
  (that times the exposure; the key 0.164 is a middle grey through ACES), `base`, `want`, `exposure`, `reads`, `age`.
  Readback failure turns metering off with a console warning.
- **Too dark by design**: S1 only corrected the light-level prior by at most 1.2, and its key (0.09) sat near sRGB 60.
  Now by day near the ground the exposure starts from the sunlight on the ground (`fxmath.ts dayBase`, a "sunny 16"):
  regolith (albedo 0.12) lit at the sun's elevation (no less than sin 17°: at a low sun one exposes for the slopes
  facing it) is put at the key, at most 6 times the prior. So a dark world stays darker than an icy one. The screen
  then corrects by (key / shown)^0.5 within 0.6-1.4. Tested: sunlit regolith sRGB 100-140 at 10-60° sun, level ground
  over sRGB 60 at 10°, ambient-lit shadow under sRGB 25. Expected at Tranquility Base, 30° sun: exposure about 2.7
  (S1: 1), so `meanL` about 0.06 and `shownL` about 0.16. The stars and the 0.02 ambient are scaled back by the opening
  past the prior, so shadows and the sky stay black. Bright white hardware in the sun now runs to white (as in
  photographs from the Moon).
- **GPU timing**: three's `resolveTimestampsAsync` returns the sum of every pass's span in the last frame; on Apple's
  tiled GPUs those spans overlap. A sum over 1.25 frame times while the frame rate holds is now refused: `gpuMs` is null,
  `gpuNote` says why, `gpuSumMs`, `gpuPasses` and `gpuTopPass` show the raw figures. The governor then works from frame
  time. (It was reading 36-50 ms against an 8.3 ms target, so with the governor on it would have stepped the render
  scale down to 0.8 for nothing.)
- **Apophis**: the refusal blamed gravity whenever the autopilot declined, even with no thrust (`accel` 0 or unknown).
  Now it says she has no thrust; gravity refusals print the pull and her thrust in readable figures (0.38 g, more than
  half her thrust (0.71 g)). With the Packet's thrust, Apophis (9.5e-6 g) is accepted. If the message comes back, her
  `space.ship.accel` at the time is the thing to read.

Browser checks: Tranquility Base, `space.apollo.view('eagle-east')` and `'blast'` at a 30° sun: lit ground mid-grey,
shadows black; `space.fx.metered`: `reads` rising, `meanL` about 0.03-0.1, `shownL` within 0.1-0.25, `exposure` about
2-4. Repeat at `space.surface.daylight(10)` and `(60)`. `space.fx.timings`: `gpuMs` null with a `gpuNote` on Apple
GPUs; `space.surface.governor()` should stay on rung 0 at 120 fps.

### Mars from a rover (2026-12-13)

Seen at Fairlead Strand from a rover 1.4 km NE of pad 6 at a 26° sun: sky near-white, ground a flat salmon plane
(detail `ready: false` after 45 s of making, rocks near 0, far 4), 65 fps (Moon 93-120), SLIDING at 2 km/h.

- **Ground detail never became ready, on any world** (`grounddetail.ts style`): main.ts sets the style every frame;
  a second call with the same style dropped the mix under way and started it again, so on its 3 ms-a-frame budget it
  never finished. The detail has most likely been missing in the browser since the third detail pass; the 45 s of
  "making" was 3 ms of CPU every frame spent restarting. Now a mix under way for the same style carries on (Moon about
  1 s of work once, then any other world about 40 ms). Test: `grounddetail.test.ts` "becomes ready on a frame budget".
  **This changes every world's close-up look and its frame time** (the detail shader now actually runs): S0's
  baselines were measured without it and should be taken again.
- **Rocks on Mars**: deserts under thin air or none (from the world's type and air class) now take 0.02 rocks/m² over
  0.3 m (as lunar regolith; was 0.002, the thick-air dune figure). Real Mars landing sites have 5-20% rock cover, about
  15 times this; more is past the rock layer's budget (the budget test's rim case). Also: no rocks within a base's
  apron plus 150 m, thinned to 0.3 out to apron + 2 km (Fairlead Strand's apron is 1.5 km): the rover at 1.4 km was on
  cleared ground. Headless counts within 200 m of a point 3 km and 10 km out: Mars 1,581 and 1,843 (were about 115
  and 133); the Moon 1,015 and 1,250.
- **The sky counted as ground in the meter**: now pixels with nothing drawn in the depth buffer (the sky dome and the
  stars write none) are left out (`lit` is the share of the screen that is sunlit ground).
- **Exposure under a dusty sky**: the day base ignored the skylight (on Mars at 26° the sky gives the ground more
  light than the sun does: direct 0.36 x sin 26° = 0.16 of full sun, sky 0.24) and so asked for about 8x, capped at
  6x the prior. Now the skylight counts (`dayBase(..., sky)`), and under a drawn sky the exposure is capped so the
  zenith shows at 0.3 after exposure (`skyCap`, about sRGB 165), after the screen's correction too. The sky model
  itself is unchanged: at 26° its zenith (0.18 of full sun, butterscotch 0.22/0.17/0.12) is about as bright as the
  horizon at 90° from the sun, darker than the horizon toward the sun (1.9: the aureole), brighter than toward the
  anti-sun horizon (0.10); this is the dust's forward-scattering phase (g about 0.6) and is what the real Mars sky does
  at moderate sun. Tested with those figures: zenith sRGB 140-185, ground (albedo 0.25) a darker mid-tone.
- **fps**: the restart loop above cost 3 ms of CPU every frame on any world with the patch drawn; that is the likeliest
  share of 65 vs 93. Not measured in a browser here.
- **Rover SLIDING on level ground**: full throttle on the Light rover asks 2.4 m/s², more than Mars's regolith holds
  (0.6 x 3.7 = 2.2), so the friction circle clipped it and flagged a slide. Now the drive gives no more than the grip
  left over from the turn (traction control); SLIDING is for real side slip only. Test in `rover.test.ts`.
- Not done: the HUD and base-label overlap at the horizon.

Browser repro (the coordinator's): Lighter at Fairlead Strand pad 6 (`space.surface.toOrbit('mars', 300)`,
`space.surface.landAtPad()`, warp to touchdown), `space.rover.give()`, `space.rover.deploy()`, then drive at least
3 km from the pad (`space.rover.drive(1, -0.05, 0)` about 60 s at 8 m/s; at 1.4 km the ground is still the base's
cleared ground), `space.surface.daylight(25)`. Expect:
- `space.surface.ground().detail.ready` true within about 2 s of the patch appearing, `makingMs` about 1,000 or less
  (once per session).
- `space.surface.ground().rocks`: near in the tens to hundreds, `drawCalls` up to 3.
- `space.fx.metered`: `lit` about the ground's share of the screen (0.4-0.6 with the horizon mid-screen, not 1.0),
  `exposure` about 3.5-4.5 (`base` with the sky cap: 0.3 / zenith, zenith luminance as drawn about 0.077), `shownL`
  0.12-0.25.
- The sky butterscotch, brighter toward the sun, not white; the ground a mid-tone with detail and stones.
- No SLIDING while driving straight on level ground.
- fps: compare with `space.surface.layers({ detail: false })`: the detail's own cost.
