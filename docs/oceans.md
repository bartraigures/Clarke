# Oceans under the ice: plan

Status 2026-12-13: **O0, O1 and O2 built (sim only, headless, with debug hooks)**; **O3 built (underwater rendering, not yet seen in a browser: section 13)**; **O4 built (the smack in play: section 14, not yet seen in a browser)**; **O6 models built (the station, smack, bell and well head, not yet seen in a browser: section 14)**; **O5 built (the autopilot: section 15, headless-tested, not yet seen in a browser)**; see section 11 for what was built, the figures that came out and where this plan turned out wrong. Owner's idea: "there are moons with an icy surface and water oceans underneath. Surface base with tunnels through the ice to underwater base with a submarine!! Draw artwork and plan". On the concept art: "Beautiful design. Make sure they are rendered as beautifully in the game" (section 12).

**Renamed (owner, 2026-12-13): the submarine class is the Phorcys (a phorcys, plural phorcyses; after the old Greek god of the hidden dangers of the deep), not the smack.** Every player-visible text says Phorcys; this plan and some code names (`smack.ts`, `SmackState`, `space.ocean.dive`) keep "smack" as the old working name.

**Agreed (owner, 2026-12-13): the recommendations of section 10 as they stand.** Names smack, bell and well; Europa and Enceladus's south pole first; the bell plus the smack diving the shaft herself (no ramp); no visible life; no dose model, habitats always buried; smacks built, sold and hired only at under-ice stations; player wells later (O8); warp in water capped at x100; oceans over about 1,000 bar wait for a later deep boat.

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

## 10. Open questions (answered: the owner agreed every recommendation, 2026-12-13)

1. **Names.** *Recommended: **smack** for the submarine (after the well smack), **bell** for the lift, **well** for the shaft.* Placeholders for the bases: *X Well* and *X Under*.
2. **Which worlds in the first build?** *Recommended: Europa (the classic: a 241 bar ceiling, 1 h down the well) and Enceladus's south pole (a 3 bar ceiling, an 8-minute ride, vents within reach at about 50 bar).* Mimas and Dione next; the deep oceans wait for the deep smack.
3. **How does the player get down?** Bell only, or also a rover ramp (18 km of tunnel on Europa)? *Recommended: bell, plus the smack diving the well herself. Ramp later, if ever.*
4. **Life?** Should anything live in these oceans? *Recommended: no visible life. Samples are chemistry with "possible microbial traces" in the text, which keeps to real physics and keeps the art to ice, rock and water.* A yes adds creatures, behaviour and a whole art pass.
5. **Deep oceans (ceilings over about 1,000 bar):** *Recommended: the deep smack with a float (O8), not a stronger foam smack.* Until then those worlds show their oceans in the fact sheet only.
6. **Radiation:** *Recommended: no dose model now. Bases are always buried; Europa's fact sheet warns.* A dose model would touch every ship and EVA, so it is a separate plan.
7. **Where smacks come from:** *Recommended: built and sold only at under-ice station yards (she cannot fly), and hired by the day there.* Carrying one down in parts is just a line in her blurb.
8. **Player wells (O8):** *Recommended: yes, as a long-term build, with a melt probe item (60 t, 1 GW, about 200,000 cr) and a well kit (lining, bell, hall) costing far more.* This is the owner's "tunnels as a long-term build".
9. **Warp in water:** *Recommended: ×100 cap as in air, stopping on alarms.*

## 11. Built: O0, O1, O2 (2026-12-13)

Sim files and minimal wiring only; nothing drawn but two grey boxes. Tests: `ocean.test.ts`, `well.test.ts`, `hydro.test.ts` (32 tests).

**O0, `sim/ocean.ts`** (and `OceanRecord` on `BodyDef` in `sol.ts`): records for Europa, Enceladus (thin spot: 3 km within 90 km of the south pole, easing to 25 km), Ganymede, Titan (brine `rho` 1,300), Callisto and Triton (`possible`), Mimas, Dione. Water density with salt and compression; the column's pressure integrated exactly (`columnPressure`, `columnDepth`); `icePressure`; `waterline`; `freezingPoint`; `shellAt`; `pressures`; the generic rule (`oceanRule`, `oceanOf`, with a seeded thin spot at a pole where tides make most of the heat); `wellRefusal` (shell up to 30 km, ceiling up to 500 bar, not `possible`); `wellSpot`; melting (`meltPerKg` with cp = 185 + 7.037 T), `boreCost`, `wellHeatLoss`.

**O1, `sim/well.ts`**: a `Well` under every base of the new kind `'well'` (`SiteKind`, `BaseKind`): dry shaft, the hall (1 bar, 20 m headroom, 60 by 30 m) with a 40 m turning basin under its pool, wet shaft, foot; pressures and zones down it; the bell on a speed-limit profile (15 m/s dry, 2 m/s within 25 m of the hall's water, 5 m/s wet, 1 m/s²), its place a function of time only (`planRide`, `rideAt`, `bellGo`, `bellStop`: stop anywhere by hand). The under-ice station `X Under`: five 8 m titanium spheres in a row 24 m north of the shaft's mouth (so the shaft stays open for a smack), walls for the ceiling's pressure (SF 1.5, at least 20 mm), floats or hangs by the generic rule, two collars facing down, `COLLAR_CAPTURE` 0.3 m, 0.15 m/s, 4°, a smack yard. Markets: `StationSite.affinity` (new, used only by well heads and under-ice stations): the head sells water cheap, the station specimens; both buy food, medicines, machinery. Sol: **Ballast Well** on Europa (0°, 71.9° W, chosen by the generator like any base) and **Barque Well** on Enceladus (80° S, 30° E, put by hand; CHECK the longitude against the tiger stripes); a generated system gets one well head on the first landable world whose ocean a well can reach (over its thin spot).

**O2, `sim/smack.ts` and `sim/hydro.ts`**: her figures from 14 parts plus a lead keel sized and slid along her to make her neutral and level with half-full tanks; RK4 on a 1/32 s grid of home time, whole steps only (the same dive at x1 and x100, bit for bit); Kirchhoff's equations with diagonal added mass and 0.3 of the Munk moment; buoyancy over seven hull points BG above her centre of gravity, each counting only what is under the hall's water; drag along and across, rotational drag; bow planes, stern planes, rudders; pump-jet (thrust line through her centre of gravity), tunnel and vertical thrusters fading with way; ballast pump (out against the sea with 1 MW); drop weights; the crush (`waterCrush`: warning at 90% of 500 bar, damage to 700, lost at 700); collisions against a distance field of the ice (keels, the station's melt dome), the floor, shaft, basin, hall and station spheres; hit damage 0.005 (v - 1)³.

**Hooks `space.ocean`** (new): `view(name, well?)` with `'station'`, `'under'` (the concept's framing: level with the smack, looking a little up at the station and the ice), `'ceiling'` (the ice over the station's west end in its floods), `'lamps'`, `'well'`, `'mouth'`, `'floor'` (a well whose floor is within her rating: Enceladus's), `'hall'`; `view(null)` puts the camera back. `lamps(group, on)` with `'smack'`, `'station'`, `'foot'`, `'shaft'`, `'bell'`, `'hall'`, `'eye'` or `'all'`. `optics({exposure, snow, beams, b, g, iso, fill, wb})` (returns the camera's gain and exposure now too). `quality('high'|'low')`. `scene()` (lamps in play, the surface and ice lamps chosen, beams drawn, ceiling triangles, icicles, snow, the last rebuild's ms). `dive` and `look` put the eye 45 m off (22 m for the bell), kept out of the ice.

**Figures that came out**

| | Europa (Ballast Well) | Enceladus (Barque Well) |
|---|---|---|
| Ice at the well | 20 km | 3.0 km |
| Hall (water surface) down | 2,315 m | 1,152 m |
| Wet shaft | 17.7 km | 1.85 km |
| Pressure at the foot | 241 bar | 3.1 bar |
| Water at the foot | 1,038 kg/m³, freezes at 269.5 K | 1,012 kg/m³, 272.3 K |
| Bell, head to station | 62 min (3.0 to the hall) | 8.1 min (1.7 to the hall) |
| Heating the wet shaft (1 year old) | 20 MW, 0.69 g of caloric a day | 1.6 MW, 0.06 g a day |
| Boring it, 1 GW probe | 11.8 days, 0.41 kg | 1.8 days, 0.06 kg |
| Station sphere | 87 mm wall, 181 t with fit-out, displaces 297 t: floats | 20 mm (minimum), floats |
| Floor | about 1,220 bar, 70 km down | about 58 bar, 48 km down |

The smack: 354 t dry (48 t of it a lead keel), 355 m³ displaced, 13.5 t of ballast for neutral (range 0-27 t covers both worlds and 15 km of depth drift), BG 0.55 m, spheres good for 734 bar; 5.1 m/s at 40% throttle, 8.1 m/s at full; turning circle about 130 m at 4 m/s; a 10° heel rights itself in under 15 s on Europa, several times slower on Enceladus.

The rule (recalibrated, `RULE.tidal` 0.1213): shell / ocean, km: Europa 20 / 46, Enceladus 28 / 58, Ganymede 100 / 50 (ice floor), Callisto 97 / 74 (ice), Titan 98 / 60 (ice), Dione 144 / 74, Mimas 3.4 (misses: a young ocean), Triton and Pluto frozen through. Mimas would take a well by the rule's limits (25 km, 15 bar): the next world.

**Where the plan turned out wrong**

- **Section 4, the station's own heat:** 5 MW melts about 1,400 m³ of ice a day, not 1.4 (a slip of a thousand): about 25 m a year off an 80 m dome if it all went up. The station must dump its heat downwards into water that carries it away; that is now a design rule, not flavour.
- **Section 5.3, buoyancy:** 1 t out of trim is 1.3 kN on Europa, not 13 kN (Enceladus's 113 N was right). She sinks at about 0.12 m/s on Europa and a third of that on Enceladus.
- **Section 5.2, her mass:** from parts she is about 355 t, not 420 t. Spheres rated for 700 bar float on their own (32 t of titanium displacing 60 t), so she needs a lead keel, not much foam.
- **Section 3.3, the smack in the shaft:** at 32 m long in a 12 m bore she must ride it nose up or nose down, and needs a turning basin under the hall's pool (40 m across and deep) to come level; and the station cannot sit under the shaft's mouth (the cutaway's layout), or it blocks her. The bell's rails dogleg to a hub sphere beside the mouth. The bell (5 m) and the smack (6.4 m) cannot pass in the 12 m bore.
- **Figures:** the waterline is 2.32 km on Europa with a 1 bar hall (2.27 in section 3.1 used fresh-ish water); Enceladus's south polar floor is about 58 bar (not 50); Enceladus's bore takes 1.8 days (not one); Europa's floor about 1,220 bar.
- Names: the generator drew "Barque" for Enceladus's well, which is also a ship class. Consider reserving class words in `worldground.ts` `RESERVED` (changes no Sol name; may rename some generated bases).

## 12. Looking like the concepts (stages O3 and O6)

The owner: "Beautiful design. Make sure they are rendered as beautifully in the game." Each picture below is listed with what the game must reproduce, how, and at what cost. Budgets: desktop 120 fps (8.3 ms a frame), iPhone 60 fps (16.7 ms, about a third of the desktop's GPU, textures under about 15 MB for the whole underwater set, registered with `render/membudget.ts`). Under the ice the scene is cheap by nature: no sky, no planet, no sun, no sun shadows, and nothing beyond about four attenuation lengths (100-160 m) need be drawn. Every light is a lamp the game knows about (the smack's six floodlights, the station's lamps and portholes), so every lit pixel has a source.

### 12.1 `ocean-under.png` (the mood reference)

| What it shows | How it will be made | Cost (desktop / phone) |
|---|---|---|
| **Water: near black, blue-teal where lit; things fade within tens of metres; reds die first** | Beer-Lambert per channel along each view ray (red about 0.35/m, green 0.06, blue 0.02, CHECK) plus scattering set by the record's `clarity`; applied in one full-screen pass from the depth buffer, after lighting and before bloom. A new `render/underwater.ts` pass; fx.ts must give it a slot before bloom (coordinate with whoever holds fx.ts then). The fog colour is not a constant: it is the in-scattered lamp light (next row), so unlit water stays black. | 0.3 ms / 0.4 ms |
| **Floodlight beams with soft edges, brightest near the lamp, marine snow sparkling in them** | Analytic cone per spot light; a short ray-march (16-24 steps desktop, 8 phone) only over the part of each view ray inside a cone, Henyey-Greenstein phase (g about 0.8: a beam is bright looking along it), attenuated on both legs. The nearest 8 lamps by screen cover; half resolution, depth-aware upsample. Starting point: the existing floodlight beam code and `render/ringfield.ts`'s haze march. | 1-1.5 ms / 1.5 ms at quarter res |
| **Marine snow: countless motes, bright only in the beams** | GPU sprites from a PCG hash grid fixed in the water (the ring field's sprites), 1-3 px, each lit in the vertex shader from the same lamp list, so they are invisible outside a beam (the picture's motes in unlit water read as stars: do not copy that). Streaks stretched by her speed through the water: the best sense of motion in the dark. | 0.5 ms / 0.3 ms at half count |
| **The ice ceiling from below: scalloped, cracked, blue-white where a lamp touches it, hanging ice and icicles** | The terrain patch machinery (`worldground.ts patchShape`) with an ice-ceiling evaluator matching `hydro.ts wellWater`'s ceiling (keels, melt dome) plus melt scallops (0.5-2 m, a normal map from a Voronoi-like cell field, triplanar), brine channels as dark lines; brinicles and icicles as instanced cones with noise displacement along the channels and on keels (seeded; a few hundred, LOD by distance). Translucency: a lamp's light enters the ice and glows blue around its hotspot (wrapped diffuse with a blue transmission term falling off over a few metres); fresnel sheen. **Lit only by lamps**: beyond their reach the ceiling is black. | 0.6 ms / 0.8 ms |
| **The station: white spheres and cylinders with seams, bolted hatches and staining; heavy lattice legs into the ice; walkways with yellow rails and grating; warm round portholes; lamp pools below** | O6 model kit from `structkit.ts`/`hullkit.ts`: sphere generator with weld seam rings and hatch bosses, cylinder modules, instanced lattice trusses (shared with the stations' trusses), grating and rails as alpha-tested strips (yellow is a functional safety colour, allowed), portholes as emissive discs at about 3,000 K with bloom, a few real spot lights plus emissive lamp heads. Wear and staining subtle (no livery). LOD: far, the spheres and the lights only. Layout from `well.ts` (spheres in a row north of the shaft). | 1 ms close / 1.5 ms with LOD 1 |
| **The big docking collar facing down, with its ring of lamps and lit throat** | A lathe of flanges and bolt rings at each `UnderStation.collars` entry, a ring of 8 emissive lamps, an emissive inner throat; capture marks for the docking camera (functional only). | in the station's figure |
| **The smack rising under it, lamps on, arms out with a sample basket** | Section 12.2. | |

### 12.2 `ocean-smack.png` (the model reference)

Reproduce, outside only (the cutaway is a drawing device, not her look): the white foam fairing in panels with fasteners and lifting eyes; the conical viewport bosses at the bow (five, matching the crew sphere); bow lamps and lamps along the top; two manipulators folded under the bow with the sample skid (and a basket in use); paired external tanks low along each side; the docking skirt (round, bolted) on top over the lock; a short fin with a mast (antennas and a lamp for the hall); tunnel thruster grilles fore and aft and the vertical thrusters' openings; the ducted pump-jet with stator vanes and a cruciform tail with the planes; bow planes. Built on the shared hull kit (plating, fasteners, functional markings: draught marks, hatch outlines). Proportions from `sim/smack.ts` (32 m by 6.4 m; parts' positions). The dark band of pressure hull that shows in `ocean-under.png` is fine as a darker titanium panel row. Cost: about 0.3 ms with her six lights; the lights themselves count in the beams' budget.

### 12.3 `ocean-cutaway.png` (the layout reference)

| What it shows | How | Cost |
|---|---|---|
| **The lit moon-pool hall: lined chamber, rows of overhead lamps, gantry crane, quay walkways with yellow rails, the pool, a boat moored** | An interior model (O6): lining panels, a crane on rails, quays, moorings; lights baked into emissive strips and three or four real lights; the pool's surface a flat plane with fresnel and a cheap reflection of the lamp rows (screen-space or a baked strip), dark below. Sized from `WELL.hall` and `WELL.basin`. | 1 ms |
| **Inside the well: lining rings, rails, lamps every 25 m, ice from grey to blue with depth** | Instanced rings, rails and lamps (`render/well.ts`), only the 300 m around the eye; the ice wall behind as a cylinder with a triplanar ice texture whose tint deepens downwards (warmer, coarser ice lower in the shell; lit only by the shaft's lamps). The water line crossing as the bell rides. | 0.3 ms |
| **Station spheres and trusses under the ice, floodlights below** | 12.1 | |

### 12.4 `ocean-wellhead.png` (the surface reference)

Reproduce: the white headframe tower over a round pressure hatch on the shaft collar; foil-wrapped, gold-banded insulated pipelines on stands; low habitats buried in ice-rubble berms with only hatch fronts and small warm windows showing; white pressurised tunnels between them; floodlight masts; pads; the cracked, rust-brown lineae (the photograph's) and Jupiter on the horizon (both already in the game). Made from the base kit (`render/base.ts`, `baseworks.ts` kind `'well'`) with three new pieces: the tower, berms (rubble heaps from the rock kit, ice-white) and habitat fronts. Cost: as any base.

### 12.5 Details NOT to copy

- **The cutaway's submarine:** a conventional finned military boat with a sail. The game's boat is the smack of `ocean-smack.png`.
- **Orange vent glow:** real vents give off almost no visible light. Vents are shimmer (refraction of warm water) and particle plumes, seen only in lamp light.
- **Ice lit from above / glowing blue everywhere:** no daylight passes kilometres of ice. The ceiling is black beyond the lamps; the blue is lamp light entering the ice.
- **Solar panels at the well head:** the base runs on a caloric plant; radiators instead.
- **An open headframe with a hoist drum:** the bell has no rope (linear motors); the tower is enclosed (it covers the dry shaft's airlock).
- **The cutaway's proportions:** the hall a fifth of the way down (physics: a ninth on Europa, about two fifths on Enceladus), and the station under the shaft's mouth (it stands beside it).
- **Motes in unlit water** (they read as stars) and lamps lighting things they cannot reach.

### 12.6 Order and checks

O3 first with placeholders (water, beams, snow, ceiling, floor, the shaft), browser-checked against `ocean-under.png` at the same camera framing (`space.ocean.dive`, then a view hook), fps logged on desktop and phone; then O6's models one at a time, each compared side by side with its picture. Agents cannot see renders: every step needs a browser look and a second pass.

## 13. Built: O3, underwater rendering (2026-12-13; O3b speed and look pass the same day after the first browser look: 10-13 fps, all electric blue, no ceiling, no beams)

Files: `render/watermath.ts` (optics, lamps, the beam integral, the camera's white balance and exposure, baked tiling textures, layouts, view framings; pure, tested), `render/underwater.ts` (the scene, the beams' scene and their node materials), `render/oceanmodels.ts` (placeholder smack, bell and station for O3; O6 replaces them), `render/fx.ts renderScene(scene, extras)` (a second scene through its own scene pass and bloom; with extras, pass 1 also writes each pixel's distance (MRT 'dist') and an overlay scene is drawn at half resolution and added before the bloom; the main pipeline is untouched). Tests: `watermath.test.ts` (optics, cone clip against sampling, beams within 8% of brute force, layouts, every view framed in free water), `underwater.test.ts` (every material, beams included, built to WGSL and GLSL; the layout). `UNDERWATER_PREVIEW=<folder> npx vitest run src/render/watermath.test.ts` writes software-traced previews of the views (the same light model, lamp choice, camera and baked ice texture; no bloom, simple shapes).

**How it is drawn (O3b).** Whenever the eye is in a well's water, shaft or hall (`wellAround` in main.ts), the underwater scene is drawn instead of the main one, in two passes. Pass 1, the surfaces: each lit by a few lamps chosen per frame for what the view looks at (`chooseFor`: points along the view and on the ice over them; desktop 6, phones 4), and the ice by its own few (the lamps aimed up or across that reach it): soft spot cones, 1/r^2, the water's toll per channel, fill (light a lamp spreads round itself by scattering, `FILL`; the only ambient, all from lamps), the ice's glow (light entering the ice spreads a few metres round each pool, and a broad faint spread tens of metres, `ICE_SPREAD`), then the water to the eye. No beam loop on any surface. Pass 2, the beams (half resolution, additive): one cone mesh per lamp (desktop 16, phones 8; the lamps that matter most to the eye), its back faces only so each covered pixel is shaded once; along the view ray inside the cone and short of the surface behind (pass 1's distance) it integrates the light the water scatters towards the eye (analytic cone clip, then equi-angular samples: desktop 8, phones 4). A cone ends where its axis meets ice, floor or a sphere. Unlit water is black; marine snow is drawn in pass 1 (additive, no distance). Before O3b every surface looped 12 lamps and marched every beam per pixel, the ice ran three cellular and a fractal noise per pixel on 80k triangles, and a sphere round the eye marched beams too: 10-13 fps.

**The water, from the record alone.** Absorption of pure water per channel from Pope and Fry averaged over each band: red 0.30 /m, green 0.055, blue 0.012 (CHECK). Scattering b = 1 / `clarity` (Europa 0.025 /m, Enceladus 0.04), held to 0.01-0.2. A lamp's light on a surface falls off with a + 0.3 b, a surface's image with a + 0.6 b. Phase: 0.7 of a Henyey-Greenstein lobe g 0.85 plus 0.3 even (CHECK). **The camera** (`cameraFor`): as an underwater camera's auto white balance would, for its subject `d` m off (the path is about d + 8 m of water: lamp to subject, subject to lens): each channel scaled by what that path took, against green (blue brought down to as little as 0.12, red lifted at most 6 times); the exposure opened by 0.6 of green's loss (base 1.4); then the sensor's crosstalk (`CROSSTALK` 0.35 of luminance into each channel), so the scene reads pale blue-green, not pure green and blue. Lit things at the subject's distance near their own colour, nearer warm, further blue-green, then nothing. Lamp lenses keep a whitish core (a clipped sensor) while green gets through.

**The lamps** (`watermath.ts`; kW, drawn as kW x 13 on the axis at 1 m): the smack's six 20 kW floods (a bow pair ahead, a chin pair on the work area under the bow, a top pair up and ahead at the ice); the station's 60 kW flood array under each sphere, a 40 kW anchor lamp on top of each aimed up and south at the ice, two 50 kW ice-wash floods on each sphere's legs splayed east and west and up (the ice over the station lit wide), a 15 kW approach light in each collar, 64 kW floods at its ends aimed out and up; four 50 kW arrays on the well foot's ring round the shaft's mouth; 3 kW lamps every 25 m in the shaft; the bell's (two 8 kW under it, one over); the hall's four warm 12 kW lamps; the camera's own 4 kW lamp, 1.5 m over the lens along the view (switchable).

**Textures** (O3b: baked once, in about 0.4 s on first entering the water, into tiling textures (ice 512 px over 24 m, floor 256 px over 32 m), sampled at three scales and rotations so they do not repeat, anchored in the well's frame; `bakeIce`, `bakeFloor`): the ceiling's melt scallops (cells about 1.6 m, sharp ridges, glassier blue dishes), small scallops (about 0.5 m), brine channels at two scales (darker, bluer, glowing more), frozen bubbles that glint, large-scale strata and patches; bump-mapped from them. Geometry: the sim's ceiling plus melt hollows of up to 1.5 m upward, on a 150-cell patch (about 40k triangles; phones 90), and seeded icicles and brinicles. The floor: sediment, cobbles, basalt outcrops, ochre and white stains scaled by the record's `vents`. The shaft wall takes the ice texture unrolled. The shaft: lining rings every 6 m, rails, lamp heads every 25 m, a flange at the mouth; the hall: walls and roof, warm strips, the quay with a yellow rail, the pool's surface (Snell's window from below). Marine snow: 5,000 motes of 2-12 mm in a 16 m box and 6,000 of 4-25 mm in a 56 m box (phones 4,500 in all), each lit in the vertex shader by the 8 lamps nearest the eye, sinking 1.5 mm/s, streaked by her motion.

**O3c (2026-12-13, after the second browser look: 71-89 fps, crazy-paving ice, orange lamps, dark teal hardware).** The ceiling's geometry now carries real relief (`iceRelief`, upward only so she never sees through what she hits): melt hollows up to 7 m deep between hanging lobes and pendants whose tips reach the sim's ice, domain-warped so they are not cells, ridged keels, frozen layers as faint terraces, small melt dishes; the patch's cells are finer near the eye (a power-1.5 spacing) and its relief is an attribute the shader uses for layering bands and for the glow (thin hanging lobes glow most). The baked scallops are soft dishes with a faint ridge, and the fine samples are warped and rescaled by the large one, so no regular cells show. The ice's inner glow is turquoise and stronger. Icicles come in curtains (`icicles`: per 22 m cell, a curved row of 6-22, up to about 15 m long mid-row) plus scattered small ones; short only over the station and none in the shaft's mouth. Lamps are cool white (`LED` about 6,500 K); the camera's red lift is held to 2 (it made near lamps orange) and the crosstalk raised to 0.5; lamp lenses record white (a clipped sensor) through the camera's exposure alone. Unlit water is a very dark navy (`uNavy`, also the veil over far surfaces), and motes show faintly everywhere. Hardware gets the lit ice overhead as a broad light from above (`ICE_FILL`, from the ice lamps' light on the ice where the view looks). Marine snow moved to the beams' overlay (it had punched dark specks into the beams through the distance target), hidden behind nearer surfaces by pass 1's distance. Beams: desktop 12 cones of 6 samples, phones 6 of 4, both at 0.4 resolution. New hook `space.ocean.parts({beams, snow, ceiling, icicles, floor, shaft, station, hall})` switches parts off to measure each one's cost against `space.fx.timings`; `optics({iceFill})`.

**O3d (2026-12-13, the ceiling's cost).** Measured in 'ceiling': 77 fps, 114 with the ceiling off (about 4.3 ms for it). Changes: the ice is drawn front faces only (seen from below), and the patch's cells are ordered nearest-the-eye first so the depth test discards most of what the lobes hide before it is shaded (the relief folds the ice over itself at a low angle: overdraw was the likely main cost); the ice takes 4 lamps (phones 3), was 6; no per-lamp highlight on the ice (the frozen bubbles glint through the glow); its broad spread through the ice comes once from the lit ice's radiance (`ICE_SPREAD_K` x uIceL), not per lamp; past the water's reach (green under 0.4%) a pixel skips the lamps altogether (textures and derivatives stay outside the branch, for WGSL's uniformity rule); the patch is 130 cells over 95 m each way (phones 80 over 80), rebuilt every 20 m. Texture taps unchanged (three). Expected about 1-1.5 ms for the ceiling, so 105-115 fps in 'ceiling'; check with `space.ocean.parts({ceiling: false})`.

**Far from the well (fix, 2026-12-13, after the owner drove the Phorcys 2 km out from Ballast Well and saw space, Jupiter and a grey box):** the underwater scene is drawn whenever the eye, or a followed phorcys or bell, is under the ice at any distance (`sim/underice.ts underIce`: within 5 km of the axis anything under the ice's top; further out, below the world's surface and between the floor and the ceiling plus 30 m). The ceiling and floor patches and the icicles are built relative to the patch's middle (the mesh placed there, the textures given the offset back), and the snow sits at the eye with its wrap done on the CPU, so all stay exact in float32 tens of km out. The station's hardware is drawn only within 1.5 km of its spheres or the shaft, and its and the foot's lamps only within their range + 120 m of the eye. In space the phorcys's and the bell's views carry only a label (no placeholder box); under the ice the manoeuvre node's label is hidden too. Test: `render/underfar.test.ts` (2, 20, 60 km).

**Placeholders** (O6 builds the real models): the smack a lathe of her fairing with a darker band of pressure hull, sail and mast, docking skirt, duct and cruciform tail, bow planes, paired side tanks, five warm viewports, her six lamp heads; the bell a white drum with a band of windows and its lamps; the station five white spheres with weld seams, walkways with yellow rails, warm portholes, tubes between them, four lattice legs each frozen into the ice, collars with lamp rings and lit throats, flood array heads.

**Hooks `space.ocean`** (new): `view(name, well?)` with `'station'`, `'under'` (the concept's framing, wider), `'ceiling'`, `'lamps'`, `'well'` (riding under the bell as it comes down the wet shaft), `'mouth'` (the well foot from below), `'floor'` (a well whose floor is within her rating: Enceladus's, not Europa's), `'hall'`; `view(null)` puts the camera back. `lamps(group, on)` with `'smack'`, `'station'`, `'foot'`, `'shaft'`, `'bell'`, `'hall'`, `'eye'` or `'all'`. `optics({exposure, snow, b, g, iso, fill, wb})`. `quality('high'|'low')`. `scene()` (lamps in play and chosen, ceiling triangles, icicles, snow, the last rebuild's ms). `dive` and `look` now put the eye 45 m off (22 m for the bell), kept out of the ice.

**What to check in the browser** (5183; `space.ocean.view('station')` and so on; compare with `ocean-under.png`):
1. `view('station')` and `view('under')`: the station's spheres lit from below by their own arrays and from the smack's floods, cones of light falling from each sphere into black water, the ice over the station glowing blue in the anchor lamps' pools with scallops and channels visible, the smack's beams reaching ahead, motes sparkling only inside the beams. Unlit water must be black, not grey or blue fog. Things should go cyan-white near to blue and then nothing within about 40-60 m.
2. `view('ceiling')`: the scallops (a honeycomb of shallow dishes with sharp ridges), brine channels as thin dark lines, glints of bubbles, icicles hanging; a blue glow spreading round each lamp's pool. If the scallops look like flat polka dots, the bump's sign is wrong (`bump(nf, H.negate())` in underwater.ts).
3. `view('lamps')`, then `lamps('eye', false)`: her six beams, soft-edged, brightest near the heads, fading blue-green. Then `lamps('all', false)`: the screen must go black (nothing lit without a lamp).
4. `view('well')`: lining rings and rails rushing past, shaft lamps every 25 m, the bell's lights coming down; the ice grey-blue behind.
5. `view('mouth')` and `view('hall')`: the foot's four arrays; the pool from above; and from below (look up from the basin).
6. `view('floor')`: Enceladus's floor in her chin floods, sediment and cobbles, faint stains.
7. Drive her (`space.ocean.dive(40)`, `drive({throttle: 0.6})`): the motes streak; the camera stays out of the ice.
8. `space.fx.timings` in each view. O3b guesses at 1440p desktop: pass 1 about 1.5-3 ms (6 lamps a pixel, 3 texture reads on the ice, 40k triangles, 11k motes with an 8-lamp vertex loop), beams 0.5-1.5 ms (half resolution, 16 cones, 8 samples, perhaps 1-2 cones deep on average), bloom as before: 100-120 fps expected (was 10-13). Phones: 4 lamps, 8 beams of 4 samples, 4,500 motes, 90-cell patches. Patch rebuilds 2-5 ms once every 28 m of travel. If slow, compare `quality('low')`, `optics({beams: 0})`, `optics({snow: 0})`, `lamps('all', false)`.
9. Things likely to need a second pass: the camera's balance (`WB` in watermath.ts, `optics({exposure, wb})`), beam strength (`b`, `iso`, `optics({beams})`), lamp lens brightness and bloom (lens 9 a channel before the camera), the ice glow (`ICE_SPREAD`), the snow's brightness, the bumps' strength, the shaft wall's seam. Beams draw over nearer hardware only where pass 1's distance says the hardware is behind; at half resolution their edges against hardware may fringe slightly.

**Left for later stages**
- O4: the smack in play (keys, HUD, docking at the collars and the pool, save v11); her lamps switchable by the player; depth-of-field-free docking camera.
- O5: autopilot.
- O6: real models from the concepts (station with walkways, grating and rails, manipulators and sample basket, the moon-pool hall's crane and quays, the well head on the surface); lamp heads with real lenses; shadows from floodlights (spot shadow maps) so lamps stop lighting through the spheres.
- O7: vents (particle plumes and shimmer, no glow), sonar's picture.
- Not done here: refraction at the hall's surface, the bell's ride as a camera sequence from the head, the surface well head (base kit), texture memory registration (two baked textures, about 1.5 MB with mipmaps, not yet counted in `render/membudget.ts`).

## 14. Built: O6, the models from the concepts (2026-12-13; not yet seen in a browser)

Files: `render/ocean/okit.ts` (a small kit: parts added with a placement and a paint, built one mesh per material, non-indexed so a part's paint can change per triangle and plates end sharp on the geometry's grid; every vertex carries colour, uv in metres and `pnl` = panel width, panel height, wear, style), `render/ocean/paint.ts` (the paint: `hullSurface` for the GPU, `paintAt` its CPU twin; styles plain, panels with seams and rivet rows, grating, bare titanium in welded plates; a baked 512 px wear tile over 8 m: grime, paint chips down to grey primer, rust streaks running down the model's own z, mottle), `render/ocean/smack.ts`, `station.ts`, `bell.ts`, `wellhead.ts`, `preview.ts` (software previews with the paint and the water's lamps), `models.test.ts`. `render/oceanmodels.ts` keeps O3's interface (`WaterMats`, the `build*Stub` names now build the real models) and adds `hull` to the materials.

**Materials.** One new underwater material, `hull` (render/underwater.ts `waterMaterial('paint', { surface: hullSurface })`): lit exactly as O3's surfaces (the chosen lamps, the water's toll, fill), with albedo, a bump height (seams down 6 mm, rivets up 8 mm, grating bars) and specular per pixel from the paint. Lenses, portholes, viewports and the collars' throats use O3's glow materials.

**The smack** (ocean-smack.png, painted as ocean-under.png): her fairing a lathe on her panel grid (16 plates round, 2.4 m rows, odd rows staggered), white with a continuous band of dark titanium plates along each side (equator to 45 deg below, from the skirt to the bow, laid square) and a dark titanium bow cap over the crew sphere; five viewport bosses with bolted rims; her six floods in housings with the lens at each SMACK_LAMPS place (bow and chin recessed with bezels, the top pair raised on pedestals); keel and drop weights, the chin skid, paired bottles on straps, tunnel thruster grilles fore and aft, vertical thrusters' grilles, deck grilles, lifting eyes, access plates, draught marks, the bolted docking skirt over the lock (x -4.8) with its clamps, a fin with a sonar dome, whip and the hall lamp; the duct (a closed ring section), six stator vanes, struts, tail cone. Moving parts (`poseSmack(model, pose)`, `SmackPose`): `prop` (spin), `bowplane-l/r`, the tail's trailing parts `flap-port/stbd` (stern planes) and `flap-top/bottom` (rudders), two arms (`yaw`, `shoulder`, `elbow`, `wrist`, `grip`; `ARM_STOWED`, `ARM_WORK`) and the basket on its skid or lowered on cables (`basket` 0..1). 25k triangles, 24 draw calls.

**The station** (ocean-under.png, laid out by sim/well.ts): per sphere, plating in 16 gores and 8 rows with weld seams and rivets, a girth belt, five portholes in heavy bolted rims, a big bolted hatch, pipes over the shoulder, junction boxes, a ring catwalk of grating with yellow rails and toe band, four square lattice legs (dark gunmetal) to foot plates with anchor rods frozen into the ice, its flood array (six lenses in a housing on struts), its anchor lamp recessed in the upper south shoulder, ice-wash floods in cans on brackets off the necks; between spheres a neck, bolted flange, domed bulkhead, a fat ribbed module (2.8 m radius; the two by the hub with lit windows), a catwalk along the south side, pipe runs on saddles, and slung under it a long tank or a rack of bottles; booms off the end spheres for the end-wash floods; under spheres 1 and 3 a trunk down to the flared collar with its bolt ring, capture marks, eight lamp heads and lit throat; over the hub the bell's ribbed trunk up into the ice; round the shaft's mouth the well foot's ring girder with its four arrays. LOD per bay (`LOD_NEAR` 75 m): 144k triangles all near, 18k all far; about 14 draw calls. Lenses and portholes are always drawn.

**The bell** (ocean-cutaway.png): a plated capsule with domed ends, frame rings, a band of lit windows, guide beams on both rails with shoes, rollers and motor reaction plates, bolted hatches top and bottom, its three lamps in housings at their lights. 6k triangles, 3 draw calls.

**The well head** (ocean-wellhead.png, in the base kit, `render/base.ts` for kind `'well'`): the shaft collar and white drum (lock house) with a bolted maintenance hatch, door, lit windows, ladder, stairs and a round deck with yellow rails; an enclosed tower over it (no rope, no hoist drum: section 12.5) braced by four lattice legs, its lit control cab with a railed deck, aerials and beacon; two foil-wrapped water mains with gold bands on stands, over the habitat tunnel on a pipe bridge, to a half-buried pump house; white tunnels with ring frames into the south and east habitats' mounds; two floodlight masts. A well head builds no solar arrays now (`baseworks.ts`; radiators and the caloric plant instead).

**Previews:** `OCEAN_PREVIEW=<folder> npx vitest run src/render/ocean/models.test.ts` writes the smack (side, quarter, bow, stern, working pose, in her floods), the station (the 'under' framing lit and in the water's lamps, wide, close), the bell and the well head.

**What to check in the browser:** `space.ocean.view('under')` and `'station'` side by side with ocean-under.png; `view('lamps')` (her housings and lenses); `view('well')` (the bell); `view('mouth')` (the foot ring and arrays); a well head from the surface. Look for: seams and rivets reading as fine lines and dots (not moire), the bump's sign (rivets raised), the wear (chips and streaks) neither too strong nor invisible, the dark titanium row and bow cap, lens glow and porthole warmth, LOD pops at 75 m, fps (`space.fx.timings`) with the station near.

**Round 2 (2026-12-13):** the station hangs 6 m under the ice (`STATION.drop`, was 14: legs of 18-22 m); two 40 kW hull-wash floods per sphere (`FLOODS.hull`) on outriggers from the south legs' shoulders, aimed back onto the modules either side (the modules read pale from below; chosen in the 6-lamp set in the 'under' and 'station' views); the collars' approach lights on the throat hatch (mouth + 0.86 m); the smack's dark plates one continuous band per side; the station's modules, tanks, bottle racks, catwalks, legs, flood arrays, end booms, hub trunk and collars (throat open from below) are solids in the sim's distance field (`sim/hydro.ts stationSolids`, figures in `STATION.shape`, shared with `render/ocean/station.ts`); the wear texture registered with the memory budget (`paint:ocean-wear`). **Known gaps:** the smack's pose is applied only when `WaterFrame.smack.pose` is given (main.ts, O4).

## 14. Built: O4, the smack (Phorcys) in play (2026-12-13)

Player-visible name: **Phorcys** (owner, 2026-12-13): class `PHORCYS_CLASS` (id `'phorcys'`), the stations' yard `['phorcys']`, controls group `phorcys`, units named "Phorcys 1", HUD `PHORCYS`, panel, messages and the manual. Below, "smack" is the working name.

Files: `sim/undersea.ts` (the player's place: aboard the ship, in a well's bell, at the moon-pool hall or the under-ice station, or at a smack's helm; the bells; the smacks owned or hired, their berths, docking, the helm's keys, the HUD lines, the panel's contents, the save section; pure, tested in `undersea.test.ts` with the whole round headless at both wells), `ui/undersea.ts` (the panel, bottom right), main.ts glue (keys, camera, HUD, drawing, warp), `ui/controlsdata.ts` group `smack`, save v11 (section `oceans`; v10 saves gain an empty one), the manual (section 8, "Under the ice").

- **Class and yard:** `PHORCYS_CLASS` (600,000 cr; hire 2,500 cr a day, the yard wants three days' worth; resale 70% less damage; a hired smack lost costs half her price; repairs 25% of price per hull lost). Sold and hired only at an under-ice station's yard (`UnderStation.yard`). A new one berths at a free collar, else in the moon pool (two moorings, side by side along east-west).
- **Berths:** a collar: her docking skirt's rim (body x -4.8, z 3.5 m) at the collar's mouth, level, on any heading. The pool: at the basin's surface (axis 2 m under). Berthed she is held (not stepped). Docking (`g`): within a funnel (skirt within 4 m across, 6 m below and 1 m above the mouth, under 0.5 m/s, within 10 deg of level; or in the basin within 8 m of the surface, under 0.6 m/s) the guides draw her in at 0.3 m/s (at least 6 s, smoothstep, slerp), then the player steps into the station (collar) or the hall (pool). `COLLAR_CAPTURE` (0.3 m) is left as the guides' final mating; a hand-flown capture to 0.3 m would be very hard with these dynamics. O5's autopilot can replace the haul.
- **Launch:** from a collar trimmed 200 kg heavy so she sinks clear; from the pool neutral. One smack in the water at a time; she is left only berthed.
- **The bell:** one per well; if it is not at the player's stop it is called there first (`calling`), then rides. Riding or at the helm, warp is held to x100. The ship's keys are held off while below (time, saving, panels, the map and `b` still work).
- **Keys at the helm** (modal, as the rover's): `=` `-` throttle by 0.1 (shift 0.02), `x` all stop, Shift+`x` drop weights, `w` `s` planes (dive, rise), `a` `d` rudder, `i` `k` heave, `j` `l` sway, `q` flood, `e` pump out, `y` trim (the pump holds neutral until the hand pump is used), `f` lamps off / dim (5%) / full, `g` dock, `c` chase camera; shift fine (30%). No new keys in the game: all reuse keys, as the rover does. Touch: a held pad (A W D, Q S E, I K Fine, J L) and buttons (Thr+, Thr-, Stop, Dock, Trim, Lamps, Behind).
- **Camera:** on the smack or the bell the camera's yaw and pitch are in the well's east-north-up axes; at the helm it eases round behind her heading; the existing `eyeInWater` keeps it out of the ice. The bell ride: 22 m above the bell going down, below it going up.
- **Drawing:** the shown smack (at the helm, else one being hauled, else the first berthed at the player's well) goes to `oceanRun.smack` with her pose (`drawPose`: planes, rudder, propeller from throttle) and lamp gain into `WaterFrame.smack`.
- **A smack lost at the helm** (crushed or wrecked): the player is put in the station ("its boats bring her crew in"); a hired one's charge is taken from the purse (not below zero). A stopgap.
- **HUD:** depth (under the ice, in the shaft, or under the pool's surface), bar, % of rating with the creak warning, hull, last strike, speed, heading, pitch, roll, rising/sinking, throttle, ballast against neutral, pump, lamps, power (caloric, no limit), stores (30 days, made up at a berth), the nearest collar's range, bearing and height, the moon pool's range, under-ice and over-floor clearances.
- **Hooks:** `space.ocean.play`: `state()`, `act(name, arg)` (the panel's actions: bell, stopbell, buy, hire, launch, sell, repair, dock, lamps, trim, allstop, services), `bell(to)`, `dock()`, `check()`.
- **Not done:** the bell is drawn on the shaft's axis at the station's stop (the dogleg to the hub is not modelled); the smack riding the shaft by hand is possible but hard (no autopilot until O5); berthed smacks other than the one shown are not drawn; lamp levels feed only the drawing.

**What to check in the browser** (5183, a fresh game; `?credits=1000000` for a purchase):
1. Get to Enceladus: `space.surface.toOrbit('enceladus', 20)`, then `space.surface.landAt(-80, 30)` (Barque Well) or `1` if it is the nearest pad (`space.surface.sites()` lists them). Landed there, the panel (bottom right) shows WELL HEAD with two bell buttons; the HUD shows "WELL HEAD".
2. **Bell down to Barque Under:** the camera rides above the bell down the dry shaft (lamps every 25 m, lining rings), through the hall's water and down the wet shaft; warp to x100 works (8 min ride). Check the eye stays inside the 12 m bore and the HUD's BELL line counts down. At the bottom: "At Barque Under", the trade panel opens with the station's market and no SHIP SERVICES.
3. **Hire** (or Buy). The camera moves to her berthed under collar C1. Check she sits just below the collar, skirt to the mouth, not inside a sphere.
4. **Launch** (`u` or the button): HUD shows SMACK lines; she sinks slowly. Fly: `=` a few times, `w`/`s`, `a`/`d`, `i`/`k`, `j`/`l`, `q`/`e`, `y`, `f` (lamps dim and off: beams go), Shift+X. Check the chase camera follows behind her in the well's axes and stays out of the ice; the propeller turns and the planes and rudder move with the keys; warp is held at x100.
5. Dive to the floor at Enceladus (about 48 km down: long; or just a few hundred m) and watch the crush % climb.
6. **Dock:** come back under collar C1 (HUD gives range, bearing and height of the nearest collar), slow, level, `g`: she is drawn in, the station's market opens.
7. **Bell to the head:** back aboard the ship at the head; lift off works again.
8. **Save/load:** quick-save (`p`) at the helm mid-dive, shift+`p`: she is where she was, at the helm, same throttle and lamps. Also in the bell mid-ride.
9. On a phone (or `?touch=1`): the pad and buttons at the helm; the panel's buttons.
10. Europa (Ballast Well): the same with a 62 min bell ride and 241 bar at the station.


## 15. Built: O5, the autopilot (2026-12-13; headless only, not yet seen in a browser)

Owner: "can the sub have an auto return to dock point?" Files: `sim/phorcyspilot.ts` (the pilot, pure), `sim/undersea.ts` (`autopilot(goal)`, `manual()`, `advance(u, t)` steps the helm smack with the pilot before every grid step, `dockUnit` (the `g` capture, shared), `pilotWorld`, `pilotName`, the HUD line and panel buttons, the save), main.ts (keys, panel, warp, hooks, camera), `ui/controlsdata.ts`, the manual. Tests: `phorcyspilot.test.ts` (31).

- **Real physics only:** the pilot sets her controls (throttle, planes, rudder, heave, sway, the pump's trim) before each 1/32 s step on hydro.ts; no teleporting, the docking is the collar's guides as with `g`. Warp-invariant: the same trip at x1 and x100, bit for bit (tested); warp up to the water's x100 cap; back to x1 when the pilot ends.
- **Inner loops (`steer`):** a wanted nose direction (works level or nose up in the shaft: rotation vector to the wanted nose, rate loops with integrators, gains eased with speed as the fins bite) and a wanted velocity in her own axes (pump-jet with a drag feed-forward, tunnel and vertical thrusters), the pump holding her neutral. `holdAt` turns a place to keep into a velocity (braking-distance limited).
- **Return and dock** (`H`, panel 'Return and dock'): the nearest free collar, else the moon pool. Straight down first if she is within `PILOT.iceClear` (30 m) of the ice: icicles hang up to about 22 m and are not solid in the sim (`render/watermath.ts icicles`; the tests check her hull against the same icicles the renderer draws); cruise at 5 m/s under the ice's hanging ice (the ceiling sampled along the way), to a point 80 m along the station's row, then along the row to 18 m under the collar heading east or west (the row's own icicles are cut to 1.2 m; tanks and bottle racks under the modules clear her back by 1.3 m), settle to 0.5 m, rise at 0.25 m/s, and at 2.6 m under the mouth (0.7 m across, under 0.25 m/s, 4 deg) the guides take her. Typical: 3-12 min from up to 1.8 km, 20 min from 600 m deep; never nearer than 1.1 m to any solid, 1.9 m to an icicle.
- **The moon pool** (`Shift+H`, or no collar free): to 45 m under the shaft's mouth, pitch up over 90 s, climb nose first at 1.2 m/s with her section (not her axis) centred in the 12 m bore (skirt and fin stand 5 m off her top), level in the turning basin, surface and moor. Enceladus 34 min, Europa 4.2 h (17.7 km of shaft; on Europa her righting moment nose up needs about 0.6 of her pitch authority). Clearance in the bore about 1.25 m.
- **Also:** hold depth, heading and speed (`T`; kept under the ice's hanging ice); go to a point (hooks: east/north, a bearing and range, or 'foot'), stopping there; follow the ice (40 m) or the floor (20 m) on her heading (looking 150 m ahead); up the shaft, down the shaft (pitch down in the basin, down the bore, level out under the mouth).
- **Taking over:** any helm key (W A S D, I J K L, Q E, = -, X, Y) hands her back, throttle kept; `H`/`T`/the same panel button again turns it off. Saved with the game (section `oceans`, `pilot` per smack).
- **Hooks** `space.ocean.play`: `pilot('home'|'pool'|'hold'|'ceiling'|'floor'|'up'|'down'|'off' | goal)`, `goto(east|'foot', north, depth, speed)`, `bearing(deg, range, depth, speed)`, `autopilot()` (goal, phase, note), `eye()` (the chase camera's distance from her now, the set distance, the warp).
- **Fixed on the way:** the shaft's free-water field had a false lid where the shaft met the basin (`max()` of the two capped at the basin's floor; she jammed 52 m under the pool); the shaft now runs on up inside the basin.
- **Chase camera at x100:** not reproduced headlessly. Two causes fixed: the underwater scene was drawn only within 5 km of the shaft (at x100 she covers that in seven seconds, and the eye then saw the main scene), now wherever she is; and the chase yaw eased in real time, now as fast in her time (square root of the warp). Check `space.ocean.play.eye()` at x100: `dist` should equal `set`.

**What to check in the browser:** at the helm, `H`: the HUD's AUTOPILOT line through its phases (down clear, to the station, under the collar, rising), x100 warp on the transit, docking at the collar; `Shift+H` (or with both collars taken) at Enceladus: nose up under the mouth, the camera on her up the shaft, level in the basin, moored; `T` and a helm key to take over; the panel's buttons; touch: Home and Hold buttons; `space.ocean.play.eye()` at x100.
