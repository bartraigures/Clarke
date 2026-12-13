# Oceans under the ice: plan

Status 2026-12-13: **plan and concept art only, nothing built.** Owner's idea: "there are moons with an icy surface and water oceans underneath. Surface base with tunnels through the ice to underwater base with a submarine!! Draw artwork and plan".

Figures marked *(game)* come from a throwaway script using the game's own data (`sol.ts` masses, radii and orbits; `worldground.ts` surface temperatures) and the generic rule in section 2. Published figures that are uncertain or that I could not check here are marked CHECK.

## Summary

**What the player will be able to do**

- Land at a **well head**, a surface base on an ocean world. Most of it is buried under ice rubble, and it stands over a vertical shaft (the **well**) bored right through the ice shell.
- Ride the **bell**, a pressurised lift car, down the well. The top part of the well is dry. Lower down it is full of water, because sea water rises up any hole through floating ice to about nine tenths of the way to the surface (section 3). Where that water starts there is a sealed **moon-pool hall**.
- Reach the **under-ice station**: white pressure spheres pressed up against the underside of the ice at the foot of the well, with docking collars that face down.
- Buy or hire a **smack**, a 32 m crewed research submarine. Fly her **by hand** (planes, rudder, throttle, heave and sway thrusters, trim) or by **autopilot** (hold depth, go to, follow the ice ceiling or the sea floor, dock). Time warp works in water.
- **Explore** in the dark: an inverted landscape of ice overhead, marine snow in the floodlights, a rocky floor with warm vents where the data allows. Sonar maps what the lights cannot reach. Take vent and ice samples (Specimens & Cores) and sell them.
- Later: **sink your own well** anywhere on an ocean world with a melt probe. On Europa an 8 m pilot bore takes about five days and 0.2 kg of caloric; the full 12 m well about 12 days and 0.4 kg.

**Where it works** (decided from each world's ocean record, never by name)

| World | Shell | Pressure under the ice | Floor | Verdict |
|---|---|---|---|---|
| **Enceladus, south polar terrain** | 2-5 km | **3-5 bar** | rock, vents, about 50 bar | Easiest. First build |
| **Europa** | 15-25 km | **about 240 bar** | rock, about 1,200 bar (CHECK) | The iconic one. First build |
| **Mimas** | 20-30 km (CHECK) | about 15 bar | rock | Later (a young ocean, recently found) |
| **Dione** | about 100 km (CHECK) | about 210 bar | rock | Later: long well |
| **Ganymede, Titan, Callisto** | 50-150 km | 600-2,000 bar | high-pressure ice | Deep smack only (stage O8) |
| **Triton, Pluto** | ? | ? | ? | Possible oceans; no well |
| **Generated icy worlds** | from the rule in section 2 | from the rule | rock or ice | Same rules as Sol |

## Stages

| Stage | What | Size | Risk |
|---|---|---|---|
| O0 | Ocean records (`BodyDef.ocean`), the generic rule, water density and pressure, tests | ~400 lines | Low |
| O1 | The well (sim): geometry, waterline, bell rides, moon pool, a new base kind, the under-ice station as a place with a market; Europa and Enceladus wells | ~800 | Medium |
| O2 | Smack physics, headless: 6-DOF hydrodynamics, buoyancy and trim, crush, hitting the ceiling, floor and well, warp-invariant grid | ~1,000 | Medium-high: tuning |
| O3 | Underwater rendering: darkness, absorption, floodlight beams, marine snow, the ice ceiling, sea floor, inside the well, a placeholder smack | ~1,200 | High: browser passes, phone |
| O4 | The smack in play: class, yard and hire, keys and touch, HUD, docking at collars and the moon pool, save v11, manual | ~1,200 | Medium-high |
| O5 | Autopilot: holds, Go to, follow the ceiling or floor, dock, ride the well | ~800 | High: guidance tuning |
| O6 | Models from the concepts: well head, bell, under-ice station, smack | ~1,500 + passes | Medium |
| O7 | Play: vents and features, sampling, sonar mapping, upkeep, hazards | ~800 | Medium |
| O8 | Later: player-sunk wells (melt probe), the deep smack (float), uncrewed probes, a rover ramp, NPC smacks | separate | — |

O0, O1 and O2 can go to worktree agents with tests as the spec. O3 to O6 each need a browser look and a second pass, because agents cannot see renders.

---

## 1. What exists

- **Icy worlds:** `worldground.ts SOL_PHOTO` types Europa and Ganymede `'ice'` (102 K and 110 K), Callisto `'airless'` (134 K) and Titan `'ice'` with thick air. `paintcore.ts` types Enceladus, Mimas, Triton and others `'ice'`. Generated rocky planets come out `'ice'` when cold (`surfaceTypeFor`).
- **Generated systems have no moons yet.** `starsystem.ts` builds planets and stations only. So for now the generic rule serves cold icy planets. It will serve moons once moons are generated. Nothing in this plan is per-world.
- **Bases:** `worldground.ts` has `SiteKind` (`mine | iceworks | port | outpost`), `SOL_BASES` and `siteOn` for generated bases, with levelled aprons. `baseworks.ts` has the parts of a base (an ice hall for iceworks). Callisto and Ceres already have iceworks. Europa and Enceladus have no base.
- **Crush:** `giant.ts crushOf(air, h, crushBar)` and the class field `crushBar` (Jupiter's deep air). Water needs the same rule with a different pressure law.
- **Warp-invariant integrator:** `airflight.ts` steps RK4 on a power-of-two time grid. Air warp is capped (`airWarpRate`). The smack reuses both.
- **Body-fixed vehicles:** `rover.ts` and `rovers.ts` (driving on a world, saved in body-fixed coordinates, fleet entries, a mode with its own keys). The smack copies their shape.
- **Fleet and docking:** `fleet.ts`, `docking.ts` capture rules (1.2 m, 0.4 m/s, 6°), `damage.ts` parts, `heat.ts`.
- **Trade:** Water & Volatiles (14 cr) and Specimens & Cores (900 cr, 0.02 t a unit) exist. Landers fly on water (`landerWater`), so a well head is a natural place to buy it cheaply.
- **Caloric:** 1 kg releases about 2.5 × 10¹⁵ J (`docs/wings.md`). Every heat job in this plan costs grams.
- **Save:** `SAVE_VERSION` 10.

## 2. Which worlds have oceans

### 2.1 The record

A new optional field on `BodyDef`:

```ts
ocean?: {
  shell: number;        // ice shell thickness, m (mean)
  shellMin?: number;    // thinnest place (Enceladus's south pole), m
  thinAt?: { lat: number; lon: number; radius: number }; // where it is thinnest
  depth: number;        // liquid depth, m
  floor: 'rock' | 'ice';   // silicate floor, or high-pressure ice (III, V, VI)
  salinity: number;     // g/kg
  Tb: number;           // temperature at the ice-water boundary, K
  clarity: number;      // light attenuation length, m (unknown everywhere: a game choice)
  vents: number;        // 0..1 how active the floor is (rock floors only)
  confidence: 'measured' | 'likely' | 'possible';
}
```

Sol's moons get published values as data points, as Mars has its height map. Every other body gets `oceanOf(def, defs)`, the generic rule. A `'possible'` ocean is shown in the fact sheet, but no well is generated there.

### 2.2 Sol's oceans

| | Europa | Enceladus | Ganymede | Titan | Callisto | Mimas | Dione |
|---|---|---|---|---|---|---|---|
| Gravity *(game)* | 1.315 | 0.113 | 1.425 | 1.354 | 1.236 | 0.064 | 0.232 m/s² |
| Surface (game) | 102 K | ~75 K | 110 K | 94 K | 134 K | ~64 K | ~87 K |
| Shell | 15-25 km (CHECK; estimates range from under 10 to over 30) | mean 20-25, south pole 2-5 km (CHECK) | ~150 km (CHECK) | 50-100 km (CHECK) | 130-200 km (CHECK) | 20-30 km (CHECK) | ~100 km (CHECK) |
| Ocean | 60-150 km (CHECK) | 26-31 km (CHECK) | ~100 km, between ice layers (CHECK) | hundreds of km? (CHECK) | thin or none (CHECK) | ~? (CHECK) | ~65 km (CHECK) |
| Floor | rock | rock (porous core) | ice VI | high-pressure ice | ice | rock | rock |
| Salinity | unknown; perhaps a few to tens of g/kg (CHECK) | 5-20 g/kg NaCl, pH 8.5-11 (CHECK) | salty (CHECK) | dense brine, 1.27-1.35 t/m³ (CHECK) | ? | ? | ? |
| Evidence | induced magnetic field; young chaos terrain; plumes tentative (CHECK) | plumes of about 200 kg/s (CHECK), silica grains and H₂ point to vents over 90 °C (CHECK) | auroral rocking | tides (k₂ about 0.6) | induced field | orbital libration | tides and libration |
| Confidence | likely | measured | likely | likely | possible | likely | likely |

**Pressure figures** *(game)*, with ρ_ice = 917 and sea water about 1,030 kg/m³:

| | Under the ice | Per km of water | Floor |
|---|---|---|---|
| Europa (20 km shell) | **241 bar** | 13.5 bar | about 1,200 bar at 70 km down |
| Enceladus, south pole (3 km) | **3.1 bar** | 1.16 bar | about 50 bar |
| Enceladus, mean (25 km) | 26 bar | 1.16 bar | about 60 bar |
| Mimas (25 km) | 15 bar | 0.66 bar | about 30 bar |
| Dione (100 km) | 213 bar | 2.4 bar | about 360 bar |
| Ganymede (150 km) | 1,960 bar | 14.7 bar | ice III at about 2,100 bar |
| Titan (80 km) | 990 bar | 17.7 bar (brine) | high-pressure ice |

The water at the boundary sits at its pressure-lowered freezing point: about −2 °C under Europa's 241 bar (ice Ih melts about 0.074 K lower per MPa, CHECK), lower again with salt.

**Other facts the plan uses**

- **Europa's surface radiation is about 5.4 Sv a day (CHECK):** a lethal dose within a day. A metre or two of ice stops the electrons, and a few metres stop most of the bremsstrahlung (CHECK). Ganymede gets about 0.08 Sv a day (CHECK), Callisto and Enceladus almost none.
- **Europa's tides** raise and lower its surface by about 30 m every 3.55 days (CHECK). The stress cracks the shell into ridges and cycloids.
- **Enceladus's south polar terrain** radiates about 10-16 GW (CHECK) from four "tiger stripe" fractures, where the plumes vent.

### 2.3 The generic rule (for every other body)

The shell is thick enough that the heat coming up through it by conduction equals the heat made below it:

- **Conduction through ice.** Ice conducts about 567/T W/m/K, so the heat flux through a shell of thickness h is q = 567 · ln(Tb / Ts) / h. Ts is the world's surface temperature (already in `paintedTypeOf`) and Tb is about 270 K.
- **Radiogenic heat** from the rock: 4 pW/kg (CHECK, chondritic today) times the rock mass. The rock fraction comes from mean density (rock 3,300 kg/m³, ice 940).
- **Tidal heat** from orbit data the game already has: Ė = (21/2) · Im(k₂) · G M_p² R⁵ n e² / a⁶. A shell floating on an ocean dissipates more the thicker it is, so take **Im(k₂) = 0.12 · h / R**, calibrated so that Europa comes out at 20 km.
- **Solving** K/h = q_rad + α h gives one shell thickness h. There is an ocean if h is less than the depth of the water layer (from the rock fraction) and the surface is below 273 K. The floor is ice where the pressure passes about 2,090 bar (ice III); otherwise it is rock.
- **Optional later:** ammonia antifreeze for cold, outer worlds lowers Tb towards 176 K and keeps oceans alive with less heat.

Check of the rule against Sol *(game; throwaway script, not kept)*:

| | Rule: shell | Published | Rule: ocean | Floor (rule) |
|---|---|---|---|---|
| Europa | 20 km (calibrated) | 15-25 | 68 km | rock, 1,180 bar |
| Enceladus | 28 km | 20-25 mean | 57 km | rock, 97 bar |
| Ganymede | 128 km | ~150 | 28 km | high-pressure ice |
| Callisto | 119 km | 130-200, doubtful | 57 km | high-pressure ice |
| Titan | 111 km | 50-100 | 50 km | high-pressure ice |
| Dione | 136 km | ~100 | 96 km | rock |
| Mimas | **3.6 km** | 20-30 | — | rock |
| Triton | frozen solid | possible | — | — |

The rule is within about a third for six of the eight. It misses Mimas, because Mimas's ocean is young and has not settled (its eccentricity heats it far more than equilibrium would allow), and Triton, which was heated by its capture long ago. Sol keeps its published records anyway. Generated worlds are by definition in the rule's world.

Thin spots: a body with strong tides gets a seeded thin region at a pole, as at Enceladus (shellMin about h/6). The well generator prefers it.

## 3. The well: down through the ice

### 3.1 The water stands in the well

Floating ice is in hydrostatic balance. Water in any open hole through it rises until its column weighs what the ice weighs, which is to the depth

> waterline = h · (1 − ρ_ice / ρ_water) + P_hall / (ρ_water · g)

below the surface. On Europa (20 km shell, a 1 bar hall) that is **2.2 km + 74 m**. The rest of the shaft, **17.7 km, is full of sea water**. On Enceladus's south pole (3 km), the ice term is 330 m, but a 1 bar hall pushes the water **another 860 m down**, because gravity is so weak there. The hall would be about 1.2 km down; a 0.5 bar hall saves 430 m of that. The well generator takes the hall pressure as a figure.

So every well has three parts, and the concept cutaway shows them:

1. **The dry shaft**, from the head to the moon-pool hall. It is lined (cold ice creeps slowly, but it does creep), vacuum or low pressure, with the bell's rails.
2. **The moon-pool hall**, sealed and at 1 bar, where the water's surface is. Bare water facing vacuum would boil and freeze, which is how Enceladus's plumes work. The smack can surface here and moor.
3. **The wet shaft**, a heated water column down to the ocean. Its pressure rises with depth until, at the foot, it equals the weight of the ice.

### 3.2 Size and making it

- **Bore:** 12 m. That fits the smack (6.4 m beam) and the bell's rails side by side.
- **Melting it:** warming ice from the shell's mean temperature (about 190 K) to melting, then melting it, takes about 480 kJ/kg, or **440 MJ per m³** (ice cp 1-2 kJ/kg/K over that range, CHECK). Europa's well is 20 km × 113 m² = 2.3 × 10⁶ m³, so 1.0 × 10¹⁵ J, which is **0.4 kg of caloric**.
- **Melt probe:** a 1 GW probe sinks at P / (A · e) = 1 × 10⁹ / (113 × 4.4 × 10⁸) = **2 cm/s, 1.7 km a day: 12 days for Europa**. An 8 m pilot bore that is widened later takes 5 days. Enceladus's south pole takes a day. Ganymede's 150 km takes three months.
- **Keeping it open:** the water column loses heat sideways into the cold upper ice: about 1-3 kW per metre in the first years, falling as the ice round it warms (CHECK; radial conduction 2πkΔT / ln(R/r)). On Europa that is about **10-30 MW, up to about 1 g of caloric a day**. The cost is trivial, but heating is vital: without it the water's top freezes in hours and the upper wet shaft closes over weeks. In game terms this is a small daily upkeep for the base, and an event if it fails.
- **Squeeze:** at the waterline the ice pushes in with ρ_ice g z_w more than the water pushes out (27 bar on Europa). Deeper down the difference falls to nothing at the foot. The lining takes it near the top; warm ice lower down flows slowly inwards and is melted back by the heaters.
- **Tides:** the whole shell rides the tide, so the water level in the well hardly moves against the ice. Tidal stress does crack the shell, so wells go on quiet plates away from fresh ridges (the generator avoids the painted ridge texture's dark lines). The lining has sliding joints.

### 3.3 The bell (the lift)

- A 1 bar pressure car, 5 m across and 8 m tall, carrying 12 people or 20 t. It runs on rails with **linear motors, without a rope**: a hoist rope cannot hang 20 km, because steel at Europa's gravity breaks under its own weight at about 170 km with no safety margin (σ/ρg), and a safety factor of 5 leaves 35 km. A rope would work, but only just.
- **Speeds:** 15 m/s in the dry shaft (deep mine hoists run at 15-18 m/s, CHECK) and 5 m/s in water (drag).
- **Ride times** *(game)*:

| | Dry | Wet | Total |
|---|---|---|---|
| Enceladus, south pole | 1.2 km, 1.3 min | 1.8 km, 6 min | **about 8 min** |
| Europa | 2.3 km, 2.6 min | 17.7 km, 59 min | **about 1 h** |
| Dione | 11 km, 12 min | 89 km, 5 h | about 5 h |
| Ganymede | 17 km | 133 km, 7.4 h | about 8 h (and 1,960 bar at the foot) |

- The player rides it as a short camera sequence with warp: lamps every 25 m sliding past, the ice wall turning from grey to blue, the water line, the moon-pool hall. The bell can also be stopped by hand at any depth.
- **The smack can dive the well herself** (open world: anything the bell does, she can do), at about 3 m/s with 2.8 m of clearance a side. That is 1.6 h on Europa, with warp.

### 3.4 What the player does at the head

At the well head's services panel: **Go down** (bell to the under-ice station), **Moon pool** (bell to the hall, where a smack can be moored), **Buy water** (cheap: it is pumped up the well), and fuel and repairs as at any base. Rovers ride the bell's cargo deck (20 t) in a later stage. A drivable ramp for a rover is possible: a 1-in-8 decline down to Europa's hall is an 18 km tunnel. That is an open question.

### 3.5 Radiation

The habitat at the head is always buried under 3-5 m of ice rubble (the concept shows the berms). That is right on Europa and harmless elsewhere, so no world-specific rule is needed. There is no dose model in the first build (open question 6).

## 4. The under-ice station

- **Where:** at the foot of the well, against the ice ceiling. On a thin-shelled world it sits in a shallow dome melted into the ceiling.
- **Pressure:** the people live at 1 bar inside pressure hulls. At 241 bar outside, saturation diving is not possible (the practical limit is about 70 bar, CHECK).
- **Hulls:** titanium spheres 8 m across. The wall is t = P r · SF / (2σ) = 24 MPa × 4 m × 1.5 / (2 × 830 MPa) = **87 mm**, so a sphere weighs about 80 t and displaces 276 t. **She floats.** The station presses **up** against the ice, held off it by truss legs that are frozen in. The legs work in compression, and anchors stop her sliding along the ceiling.
  - Generic rule: if the ceiling pressure makes the spheres, with their fit-out, heavier than the water they displace (roughly 500-800 bar and up for this design; the wall thickness grows with pressure), the station **hangs** from the ice in tension instead. Titan's and Ganymede's stations would hang; Dione's would float. The model is the same; the legs are drawn as ties.
- **Its own heat melts the ceiling, slowly.** 5 MW of waste heat would melt 1.4 m³ of ice a day (5 MW / (334 kJ/kg × 917 kg/m³)): about 5 cm a year off a 10,000 m² roof, the same order as the ice's own growth or melting at its base (CHECK). The station dumps its heat downwards and re-sets its anchors every few years. Flavour for the fact sheet, and a reason for the shallow melt dome above it.
- **Docks:** collars that face down, under the spheres. The smack rises into a collar and seals a skirt, and the crew pass through dry at 1 bar. That is how real submarine rescue mating works. Capture rule: within 0.3 m, 0.15 m/s and 4° (tighter than in space, because the water damps her).
- **Market:** Specimens & Cores, cheap Water & Volatiles, a smack yard (buy, hire, repair). It buys food, medicines, machinery and instruments. Caloric power plant.
- **Name:** generated like any base. The station takes the well's name with a suffix (placeholders: *X Well* and *X Under*).

## 5. The smack (the submarine)

### 5.1 Name

**Smack.** A 19th-century **well smack** was a fishing smack with a flooded compartment amidships (the *well*) that kept the catch alive in sea water flowing through it. A boat built round a flooded well fits a vessel that lives in a flooded shaft. "Smack" is not used by any class (`shipclass.ts`, `npcclass.ts`, rovers, the gig). The lift is the **bell**, after the diving bell, and the shaft is the **well**.

### 5.2 Figures (first design, to be checked from parts in O2)

| | |
|---|---|
| Size | 32 m long, 6.4 m beam over the fairing |
| Layout | Three titanium pressure spheres (4.6 m inside) and a short cylinder, end to end inside a free-flooding fairing of syntactic foam: crew sphere at the bow (five viewports), machinery, laboratory, lock and docking skirt |
| Crew | 4, with berths for 4 more; 30 days of stores |
| Mass | about 420 t submerged (CHECK from parts) |
| Rating | `crushBar` **700** collapse, **500** working. That is 19 km under Europa's ice; every part of the Enceladus, Mimas and Dione oceans |
| Hull | spheres 104 mm thick (75 MPa collapse at r 2.3 m, σ 830 MPa); about 32 t each and 60 t of displacement each |
| Power | caloric closed-cycle turbine, 2 MW electric. A day at full power uses 0.07 g of caloric |
| Drive | one ducted pump-jet at the stern; four tunnel thrusters (two fore, two aft, 25 kN each, CHECK); two vertical thrusters |
| Speed | 5 m/s cruise (about 350 kW at the shaft), 8 m/s top (1.4 MW) |
| Payload | 8 t: sample skid, manipulators, a 2 t sample bay |
| Price | about 600,000 cr; hire by the day at under-ice stations |

### 5.3 Physics

- **Buoyancy:** Archimedes, ρ_water g V. Weight and buoyancy both scale with g, so the trim is the same on every world. **How fast** she sinks or rises when out of trim does not: with 1 t of imbalance she feels 13 kN on Europa but only 113 N on Enceladus. On Enceladus her thrusters overpower her trim completely, and she hovers easily but settles slowly. That is real and worth showing.
- **Water density:** ρ = 1,000 + 0.78 S (S in g/kg), rising about 1% per 230 bar with compression (about 4.4 × 10⁻¹⁰ /Pa, CHECK). Titan's brine (1,270-1,350) comes from the record.
- **Trim:** variable ballast in hard tanks. Pumping water out against the sea costs P · V: 10 m³ at 300 bar is 300 MJ (5 minutes of a 1 MW pump). Her hull compresses slightly differently from the water, so neutral trim drifts with depth. The autopilot re-trims; by hand there are trim keys. **Drop weights** for an emergency ascent.
- **Stability:** her centre of buoyancy is about 0.3 m above her centre of gravity, so she rights herself in roll and pitch. The restoring moment W · BG · sin θ is also weak in low g, so she wallows on Enceladus.
- **Drag:** ½ ρ C_D A v², with C_D about 0.12 (CHECK) on her 32 m² frontal area: 70 kN at 6 m/s. Sideways and vertical C_D is about 0.8 on her side area, so she is slow to crab.
- **Added mass:** water moves with her. Along her length it adds about 10% of what she displaces; across and vertically, about 90%. That matters for docking: a lateral thruster has nearly twice her mass to move.
- **Control surfaces:** bow planes, stern planes and rudders give lift ½ ρ v² S C_Lα α, which is useful above about 1 m/s. Below that the thrusters steer.
- **Integration:** body-fixed frame (like the rover), RK4 on `airflight.ts`'s power-of-two grid, so a dive is the same at any warp. Warp in water is capped at **×100** (like air) and stops on any alarm.
- **Heat:** the sea at 271 K is the best heat sink in the game. The heat rule never limits her.

### 5.4 Crush and hazards

- **Crush:** `crushOf` adapted to water pressure. Over 90% of her working rating: warning and hull creaks. Over the working rating: part damage grows with time (spheres, viewports, seals). At the collapse rating: lost. The depth gauge shows **% of rating** beside depth and bar.
- **Ice ceiling, floor, well walls:** collisions through `damage.ts` parts (bow sphere, planes, thrusters, pump-jet). Water damps speeds, so most bumps are scrapes. 1 m/s is harmless, 3 m/s does a few %, and ramming at full speed wrecks her.
- **Freezing in:** a smack moored in the moon pool of a well whose heating fails is iced in until it is fixed (or blasted free at a cost).
- **Vents:** vent water can be well over 300 °C (it cannot boil at 1,000 bar or more). Staying in the plume heats the skin: damage over about 2 minutes.
- **Lost in the dark:** no satellite navigation. Her inertial and Doppler navigation is perfect in the game, but the camera sees 30-80 m at best. Sonar is how she finds her way home.

### 5.5 Sensors and lights

- **Sonar:** sound runs at about 1,450-1,500 m/s (from T, P and S). An active sonar maps the ceiling and floor out to a few km, shown as a strip and a plan display. It is the main way to find features.
- **Floodlights:** six 20 kW lamps. Visibility depends on the record's `clarity`. It is unknown everywhere, so it is a game choice: 40 m for clear water, less with marine snow.
- **Doppler log:** speed over the ceiling or the floor, within 200 m.

### 5.6 Hand controls and autopilot

A **sub mode** (key group `sub`, like the rover's): `=` `-` throttle ahead and astern, `w` `s` planes (pitch), `a` `d` rudder, `i` `k` heave thrusters, `j` `l` sway thrusters, shift for fine, `x` all stop, `t` depth and attitude hold, `y` trim to neutral, Shift+`X` drop weights (blow), `f` floodlights, `g` dock at the nearest collar or the moon pool, `u` undock. On touch: a stick for planes and rudder, plus buttons.

**Autopilot:** hold depth, heading and speed; **Go to** a station, a moon pool, a vent or a sonar mark; follow the ceiling or floor at N m; dock; ride the well up or down.

## 6. Gameplay

- **Exploring:** the ceiling and floor are generated from the record and a seed. Features are placed by data:
  - Ice keels and inverted ridges overhead
  - Brine channels and hanging ice
  - Melt domes
  - On rock floors with `vents` > 0: vent fields, chimneys and shimmering warm water
  - Seamounts
- **Sampling:** grab samples with the manipulators into the sample bay. They become **Specimens & Cores**, worth more for rare features (vents) and far worlds. Each feature can be sampled once per in-game year.
- **Trade:** a well head is a cheap water stop for landers, which fly on water. Under-ice stations buy the provisions of a remote base.
- **Mapping:** sonar-mapped area per world is kept in the save and shown in the fact sheet. Later it could earn survey fees.
- **Long-term build (O8):** buy a melt probe (60 t, 1 GW, at yards that sell mining gear), land anywhere on an ocean world and sink your own well. Europa takes 5-12 days and Enceladus's south pole one day. It becomes your base, with a bell and a moon pool, and an under-ice station later as a larger build.
- **The deep smack (O8)** for the deep oceans (Ganymede, Titan, Callisto): 1,000-2,000 bar is beyond syntactic foam (good to about 1,100 bar, CHECK). The real answer is the **float**: a big tank of light liquid that hardly compresses (the 20th-century deep-diving principle), with a small thick crew sphere for 2 people under it. Slow, but with no depth limit except the sphere's.

## 7. Rendering and frame budget

- **No sky, no planet** under the ice. Everything is dark: the only light is the smack's and the station's own. That makes the scene cheap.
- **Water:** per-channel absorption (pure water absorbs red at about 0.35/m, green 0.06/m and blue 0.02/m, CHECK), plus scattering haze set by `clarity`. Applied in the post pass from depth.
- **Floodlight beams:** spot lights, with a short ray-march for the visible beam (as the ring haze, `render/ringfield.ts`). The existing floodlight beam code is the starting point.
- **Marine snow:** GPU sprites from a PCG hash grid that moves with the water (as the ring field's sprites). Free to generate, and it gives a sense of speed in the dark.
- **Ice ceiling from below:** a heightfield patch (the terrain patch machinery, `worldground.ts patchShape`, with an ice-ceiling evaluator), scalloped, translucent blue-white in the floodlights, with brine channels and instanced hanging ice.
- **Sea floor:** the rock ground patch and rocks as on airless worlds. Vents: a particle plume and heat shimmer. **No glow**: real vents give off almost no visible light (CHECK), so the concept's orange glow is out.
- **Inside the well:** instanced lining rings, rails and lamps every 25 m, the ice wall behind; the water line and the hall.
- **Budget:** visibility under about 100 m, so the draw distance is short. Desktop target 120 fps: beams about 1-2 ms, sprites 0.5 ms. Phones target 60 fps with beams at fewer steps, half the sprites, and textures under about 15 MB (registered with `membudget.ts`). Floodlight shadows (spot shadow maps) come later.
- **Surface:** the well head reuses the base kit with three new pieces: a headframe tower, rubble berms and buried habitat fronts.

## 8. Integration

- **Code:** `sim/ocean.ts` (record, `oceanOf`, density, pressure, waterline, melt and upkeep), `sim/well.ts` (well geometry, bell, hall), `sim/hydro.ts` (smack dynamics), `sim/smack.ts` (class, crush), `sim/subpilot.ts`, `render/underwater.ts`, `render/well.ts`, `render/ships/smack.ts`, `ui/sub.ts`.
- **Bases:** a new `SiteKind` `'well'` (or a `well` flag on any kind) chosen by `siteOn` on bodies whose record has a shell under a limit (proposed 30 km for the first build). Sol: one at Europa (on a quiet plain) and one at Enceladus (south polar terrain, about 80° S, between the tiger stripes but clear of them).
- **The under-ice station** is a place in a body-fixed frame (like Leeway Float's deck frame), not a body on rails.
- **Save v11:** a section `oceans` holds smacks (fleet entries with a medium `'water'`, body-fixed position, depth, velocity, trim, parts), wells (with any player-sunk ones and their progress), the bell's state and mapped area. The 10 → 11 migration adds an empty section.
- **Keys and manual:** a group `sub` in `controlsdata.ts`; the manual's key table (or `src/manualkeys.test.ts` fails); a manual page "Under the ice" with screenshots.
- **Hooks:** `space.ocean`: `info(body)`, `well()`, `bell(where)`, `sub()`, `state()`, `dive(m)`, `goto(target)`, `dock()`, `view(name)`, `crush()`.
- **Headless tests:**
  - The records and the rule's Sol check (section 2.3)
  - The waterline (Europa 2.27 km, Enceladus south pole 1.19 km)
  - Ride times
  - Neutral trim at Europa and Enceladus
  - A smack crushed past her rating
  - The same dive track at ×1 and ×100
  - Docking from 500 m
  - Well upkeep and freezing
  - Save round trip

## 9. Concept art

Made 2026-12-13 with `tools/concept.mjs` (prompts are in the `.txt` beside each).

- **`art/concepts/ocean-wellhead.png`**: the well head on Europa. A white headframe tower with a hoist drum over a round pressure hatch on the shaft collar, insulated pipelines (foil-wrapped) running into it, low habitats buried in ice rubble berms with only hatches and small windows showing, white pressurised tunnels, two pads (a foil-wrapped four-legged lander on one, the six-wheeled rover on the other), floodlight masts. The ice is cracked with rusty-brown lineae, and Jupiter is half lit on the horizon. Very close to the brief. Notes: it shows solar panels (the game would use a caloric plant), and the headframe is open where it should be enclosed for the dry shaft.
- **`art/concepts/ocean-cutaway.png`** (portrait): the whole idea in one picture. A surface base, then a lined dry shaft down to a large lit moon-pool hall with a submarine floating at the water's surface, then a flooded shaft with the bell on rails, opening through the ice ceiling to an under-ice station of white spheres and cylinders braced into the ice by trusses, floodlights below, a submarine approaching, and vents on a rocky floor far below. The hall sits about a fifth of the way down; physics puts it at about a ninth on Europa. Notes: the submarine here is a conventional finned boat, not the smack; the vents glow orange (real vents don't).
- **`art/concepts/ocean-under.png`**: under the ice. The station's white spheres and cylinders with truss legs into a blue, scalloped ceiling hung with ice, a big downward docking collar, and the smack rising beneath it. She has a white foam fairing with dark pressure hull showing, a bow with conical viewports, manipulator arms with a sample basket, a ducted propeller and a cruciform tail. Marine snow fills the floodlight beams. The best mood reference. Note: the ice is lit as if from above; in the game only floodlights light it.
- **`art/concepts/ocean-smack.png`**: the smack's design sheet (side elevation and three-quarter view). A white foam fairing cut away to show three dark titanium spheres and a cylinder end to end (the crew sphere with viewports at the bow, machinery, the laboratory, the lock), paired external tanks low down, the docking skirt on top, a short fin with mast, tunnel thrusters, two manipulators with a sample skid, a ducted pump-jet with a cruciform tail. This is the reference for the model (O6).

## 10. Open questions (only where the answer changes the build)

1. **Names.** *Recommended: **smack** for the submarine (after the well smack), **bell** for the lift, **well** for the shaft.* Placeholders for the bases: *X Well* and *X Under*.
2. **Which worlds in the first build?** *Recommended: Europa (the classic: a 241 bar ceiling, 1 h down the well) and Enceladus's south pole (a 3 bar ceiling, an 8-minute ride, vents within reach at about 50 bar).* Mimas and Dione next; the deep oceans wait for the deep smack.
3. **How does the player get down?** Bell only, or also a rover ramp (18 km of tunnel on Europa)? *Recommended: bell, plus the smack diving the well herself. Ramp later, if ever.*
4. **Life?** Should anything live in these oceans? *Recommended: no visible life. Samples are chemistry with "possible microbial traces" in the text, which keeps to real physics and keeps the art to ice, rock and water.* A yes adds creatures, behaviour and a whole art pass.
5. **Deep oceans (ceilings over about 1,000 bar):** *Recommended: the deep smack with a float (O8), not a stronger foam smack.* Until then those worlds show their oceans in the fact sheet only.
6. **Radiation:** *Recommended: no dose model now. Bases are always buried; Europa's fact sheet warns.* A dose model would touch every ship and EVA, so it is a separate plan.
7. **Where smacks come from:** *Recommended: built and sold only at under-ice station yards (she cannot fly), and hired by the day there.* Carrying one down in parts is just a line in her blurb.
8. **Player wells (O8):** *Recommended: yes, as a long-term build, with a melt probe item (60 t, 1 GW, about 200,000 cr) and a well kit (lining, bell, hall) costing far more.* This is the owner's "tunnels as a long-term build".
9. **Warp in water:** *Recommended: ×100 cap as in air, stopping on alarms.*
